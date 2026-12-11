import { ApiError, isAuthRefusal } from '../account/api/client.ts';
import type { AccountReader } from '../account/session.ts';
import type { ScopedStorage } from '../../core/storage/LocalStorage.ts';
import { RefreshPolicy } from '../../core/sync/RefreshPolicy.ts';
import { isMarked } from '../../core/sync/marked-answer.ts';
import { toAestDay } from '@trainingai/shared/date-utils';
import { HELD_COPY_MS } from './data/WorkoutResources.ts';
import { failureNotice } from '../../core/reporting/index.ts';
import {
  applyMuscleLibrary,
  buildCatalog,
  readExerciseMuscles,
  readRecovery,
  readSavedCatalog,
  type WorkoutCatalog,
} from './catalog.ts';

export type CatalogState = {
  cacheReady: boolean;
  status: 'loading' | 'ready' | 'error' | 'unauthorized';
  catalog: WorkoutCatalog | null;
  refreshing: boolean;
  refreshingManually: boolean;
  source: 'saved' | 'server' | null;
  notice: string | null;
};
const key = 'workout-catalog.v1';
// When the person last wrote something this catalogue lists (the journal upload). A saved catalogue
// from before it is shown but never held against a marked answer, also after a restart.
const writeKey = 'workout-catalog.last-write.v1';

export class WorkoutCatalogStore {
  private storage: ScopedStorage;
  private reader: AccountReader;
  private current: CatalogState = {
    cacheReady: false,
    status: 'loading',
    catalog: null,
    refreshing: false,
    refreshingManually: false,
    source: null,
    notice: null,
  };
  private listeners = new Set<() => void>();
  private generation = 0;
  private hydrated = false;
  private loading: Promise<void> | null = null;
  private refreshing: Promise<void> | null = null;
  private freshness: RefreshPolicy;
  private revision = 0;
  /**
   * The last catalogue built from an unmarked answer (#4547), with when and on which local day. A marked
   * answer (a lost typed starting weight) does not replace it for up to HELD_COPY_MS of the same day.
   */
  private good: { catalog: WorkoutCatalog; at: number; day: string | null; fromDisk?: boolean } | null = null;
  private lastWriteAt: number | null = null;

  constructor(
    storage: ScopedStorage,
    reader: AccountReader,
    private now = Date.now,
  ) {
    this.storage = storage;
    this.reader = reader;
    this.freshness = new RefreshPolicy(now);
  }
  /** The local day of an instant, or null when it cannot be told (an absurd time, a bad zone): never throws. */
  private dayOf(at: number): string | null {
    try {
      const timezone = (this.reader as { timezone?: string | null }).timezone;
      return toAestDay(new Date(at), timezone ?? undefined);
    } catch {
      return null;
    }
  }
  getSnapshot = () => this.current;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  cancel() {
    this.generation++;
    this.good = null;
    this.loading = null;
    this.refreshing = null;
    this.hydrated = false;
    this.freshness.invalidate();
  }
  private publish(state: CatalogState) {
    this.current = state;
    this.listeners.forEach((listener) => listener());
  }

  initialize = (manual = false): Promise<void> => {
    if (this.loading) {
      return this.loading;
    }
    const generation = this.generation;
    this.loading = this.load(generation, manual).finally(() => {
      if (generation === this.generation) {
        this.loading = null;
      }
    });
    return this.loading;
  };
  private async load(generation: number, manual: boolean) {
    let catalog: WorkoutCatalog | null = null;
    let notice: string | null = null;
    try {
      catalog = readSavedCatalog(await this.storage.get(key), this.reader);
    } catch (error) {
      notice = failureNotice('Could not read the saved program. Trying the backend.', error);
    }
    if (generation !== this.generation) {
      return;
    }
    this.hydrated = true;
    // A saved catalogue built from a marked answer is shown but is read again at once (#4547). One
    // saved before a write the person made in this run is shown too, but is not a good copy to hold:
    // the next answer has their change in it, marked or not. A write from before a restart is checked
    // when a marked answer arrives (`fromDisk`), so opening the app reads nothing more than it did.
    const written = !!catalog && this.lastWriteAt !== null && this.lastWriteAt >= catalog.savedAt;
    if (catalog && !catalog.partial && !written) {
      this.good = { catalog, at: catalog.savedAt, day: this.dayOf(catalog.savedAt), fromDisk: true };
    }
    if (catalog && this.revision === 0 && !catalog.partial) {
      this.freshness.succeeded(catalog.savedAt);
    }
    this.publish({
      cacheReady: true,
      status: catalog ? 'ready' : 'loading',
      catalog,
      refreshing: false,
      refreshingManually: false,
      source: catalog ? 'saved' : null,
      notice,
    });
    await (manual ? this.refresh() : this.refreshIfStale());
  }
  refresh = () => this.requestRefresh(true);
  refreshIfStale = (): Promise<void> => {
    if (this.hydrated && !this.refreshing && !this.freshness.shouldRefresh()) {
      return Promise.resolve();
    }
    return this.requestRefresh(false);
  };
  invalidate = ({ background = false }: { background?: boolean } = {}): Promise<void> => {
    this.revision++;
    // The person's own write (the journal upload) expired this view: the next answer is shown even
    // when it is marked, as on `main`. The held copy would hide the session they just finished. A
    // background caller (a health import) expires the view too but keeps the held copy.
    if (!background) {
      this.good = null;
      this.lastWriteAt = this.now();
      this.storage.set(writeKey, String(this.lastWriteAt)).catch(() => undefined);
    }
    this.freshness.invalidate();
    return this.requestRefresh(false);
  };
  private requestRefresh(manual: boolean): Promise<void> {
    if (!this.hydrated) {
      return this.initialize(manual);
    }
    if (this.refreshing) {
      if (manual && !this.current.refreshingManually) {
        this.publish({ ...this.current, refreshingManually: true });
      }
      return this.refreshing;
    }
    const generation = this.generation;
    const revision = this.revision;
    this.publish({
      ...this.current,
      refreshing: true,
      refreshingManually: manual,
      notice: manual ? null : this.current.notice,
    });
    this.refreshing = this.fetch(generation, revision).finally(() => {
      if (generation === this.generation) {
        this.refreshing = null;
        if (revision !== this.revision) {
          return this.refreshIfStale();
        }
      }
    });
    return this.refreshing;
  }
  /**
   * The catalogue keeps only name and muscles, so it asks for just those. A server that predates
   * `?fields=muscles` answers 400 or 404, or a body this cannot read: then it reads the full library,
   * which is what every refresh did before, so the order the app and server update in does not matter.
   */
  private async readMuscleLibrary() {
    let body: unknown;
    try {
      body = await this.reader.get('/api/exercise-library', { fields: 'muscles' });
    } catch (error) {
      if (!(error instanceof ApiError) || (error.status !== 400 && error.status !== 404)) {
        throw error;
      }
      return readExerciseMuscles(await this.reader.get('/api/exercise-library'));
    }
    try {
      return readExerciseMuscles(body);
    } catch {
      return readExerciseMuscles(await this.reader.get('/api/exercise-library'));
    }
  }
  private async fetch(generation: number, revision: number) {
    try {
      // `all` starts with the other two so the tab opens in one round, not two in series.
      // Its failure is only read when a program exists; otherwise it is ignored.
      const metaRequest = this.reader.get('/api/workout-data', { tab: 'meta' });
      const nextRequest = this.reader.get('/api/next-session');
      const allRequest = this.reader.get('/api/workout-data', { tab: 'all' });
      allRequest.catch(() => undefined);
      const [meta, next] = await Promise.all([metaRequest, nextRequest]);
      if (generation !== this.generation) {
        return;
      }
      const hasProgram =
        typeof meta === 'object' && meta !== null && 'program' in meta && !!meta.program;
      const all = hasProgram ? await allRequest : null;
      if (generation !== this.generation) {
        return;
      }
      let catalog = buildCatalog(meta, next, all, this.reader, this.now());
      // #4547. An answer that lost the typed starting weights shows lower or no suggested weights. It
      // does not replace a good catalogue of the same day held for under half an hour, on screen or on
      // disk; with none held it is built as before but marked, so it is not trusted as fresh.
      const marked = isMarked(meta) || isMarked(all);
      if (marked) {
        // A good copy read back from disk may be older than the person's last write, made before a
        // restart: then it is not held either. Looked up once, and only when it matters.
        const fromDisk = this.good?.fromDisk ? this.good : null;
        if (fromDisk) {
          let writtenAt: number | null = null;
          try {
            const stored = Number(await this.storage.get(writeKey));
            writtenAt = Number.isFinite(stored) && stored > 0 ? stored : null;
          } catch {
            // No record of a write: the saved catalogue is held as before.
          }
          if (generation !== this.generation) {
            return;
          }
          if (this.good === fromDisk) {
            if (writtenAt !== null && writtenAt >= fromDisk.at) this.good = null;
            else fromDisk.fromDisk = false;
          }
        }
        const held = this.good;
        const age = held ? this.now() - held.at : -1;
        const today = this.dayOf(this.now());
        if (held && age >= 0 && age <= HELD_COPY_MS && held.day !== null && held.day === today) {
          if (revision === this.revision) {
            this.freshness.failed();
          }
          this.publish({
            ...this.current,
            status: 'ready',
            catalog: held.catalog,
            refreshing: false,
            refreshingManually: false,
          });
          return;
        }
        catalog = { ...catalog, partial: true };
      }
      if (!this.current.catalog) {
        this.publish({ ...this.current, status: 'ready', catalog, source: 'server', notice: null });
        catalog = {
          ...catalog,
          program: catalog.program
            ? {
                ...catalog.program,
                sessions: catalog.program.sessions.map((session) => ({ ...session })),
              }
            : null,
        };
      }
      if (hasProgram) {
        const [library, recovery] = await Promise.allSettled([
          this.readMuscleLibrary(),
          this.reader.get('/api/muscle-recovery').then(readRecovery),
        ]);
        if (library.status === 'fulfilled') {
          applyMuscleLibrary(catalog, library.value);
        }
        catalog.recovery = recovery.status === 'fulfilled' ? recovery.value : null;
      }
      if (generation !== this.generation) {
        return;
      }
      let notice: string | null = null;
      try {
        await this.storage.set(key, JSON.stringify(catalog));
      } catch (error) {
        notice = failureNotice(
          'Your program loaded, but could not be saved for offline use. Retry to save it.',
          error,
        );
      }
      if (generation !== this.generation) {
        return;
      }
      if (revision === this.revision) {
        if (marked) {
          this.freshness.failed();
        } else {
          this.freshness.succeeded(catalog.savedAt);
        }
      }
      if (!marked && revision === this.revision) {
        this.good = { catalog, at: catalog.savedAt, day: this.dayOf(catalog.savedAt) };
      }
      this.publish({
        cacheReady: true,
        status: 'ready',
        catalog,
        refreshing: false,
        refreshingManually: false,
        source: 'server',
        notice,
      });
    } catch (error) {
      if (generation !== this.generation) {
        return;
      }
      const unauthorized = isAuthRefusal(error);
      const catalog = unauthorized ? null : this.current.catalog;
      if (revision === this.revision) {
        this.freshness.failed();
      }
      const reported = { apiPath: '/api/workout-data' };
      this.publish({
        cacheReady: true,
        status: unauthorized ? 'unauthorized' : catalog ? 'ready' : 'error',
        catalog,
        refreshing: false,
        refreshingManually: false,
        source: catalog ? 'saved' : null,
        notice: unauthorized
          ? 'Your account could not access the program. Check your sign-in in Settings.'
          : catalog
            ? failureNotice(
                'Could not update your program. Showing the saved version; retry when connected.',
                error,
                reported,
              )
            : failureNotice(
                'Could not load your program. Check your connection and retry.',
                error,
                reported,
              ),
      });
    }
  }
}
