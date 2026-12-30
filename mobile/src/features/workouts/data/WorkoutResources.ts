import { dropSharedRead } from '../../../core/sync/SharedRead.ts';
import { z, ZodError, type ZodType } from 'zod';
import type { ScopedStorage } from '../../../core/storage/LocalStorage.ts';
import { RefreshPolicy } from '../../../core/sync/RefreshPolicy.ts';
import type { AccountConnection } from '../../account/session.ts';
import { ApiError, aiFailureText, isAuthRefusal } from '../../account/api/client.ts';
import { toAestDay } from '@trainingai/shared/date-utils';
import { overlayHistory, type HistoryOperation } from './HistoryOutbox.ts';
import { BatchedStorage } from '../../../core/storage/BatchedStorage.ts';
import { TrainingStore } from './TrainingStore.ts';
import { failureNotice, reportError } from '../../../core/reporting/index.ts';
import { withRewardState } from '../../rewards/data/dependencies.ts';
import { queueConnection } from '../../../core/sync/UploadPacer.ts';
import { datedView, pathPrefix, retiredCopies, RETIRED_PATHS, staleCopies } from './SavedViewRetention.ts';

export type ResourceSpec<T> = {
  path: string;
  query?: Record<string, string>;
  schema: ZodType<T>;
  ttl?: number;
  partition?: string;
  /**
   * Views whose saved copies are dropped when this one is saved, this view's own earlier dates
   * included (#4481). A view keyed by day otherwise leaves one saved copy behind per day it was opened.
   */
  sweep?: Pick<ResourceSpec<unknown>, 'path' | 'query'>[];
  cache?: (data: T) => boolean;
  /**
   * Asked before a copy is saved, for a view the app also reads when the screen that keeps it is off (#5083).
   * False saves nothing and removes the copy the phone holds; a throw leaves the phone as it was.
   */
  keep?: (account: KeptAccount) => Promise<boolean>;
  /**
   * True for an answer the server marked as missing a part of itself (#4497). Such an answer never
   * replaces, or is saved over, a good copy of the same view held for the same day. With no good copy
   * held, it is shown and saved as before. Either way the view is read again soon through its own
   * backoff, and a saved copy carrying the mark is read again as soon as it is opened.
   */
  degraded?(data: NoInfer<T>): boolean;
  /**
   * For a held view whose key carries no date: the good copy is held only within the local day (the
   * account's zone) it was taken, so a copy from 23:50 is not held at 00:05 (#4547).
   */
  holdWithinDay?: boolean;
  /**
   * True for a view that lists what the person did or is about to do (the day's log, the next start
   * weights): their own write to it ends the hold, so the entry they just made shows even when the
   * re-read is marked. Off for a figure view (an energy budget, a week's zone minutes): a write expires
   * it so it is read again, but a marked answer still never replaces the good copy (#4497).
   */
  writeEndsHold?: boolean;
  /** What a refusal (401/403) says for this view, when the generic "check your account" would mislead. */
  deniedMessage?: string;
};
export type KeptAccount = { storage: ScopedStorage; origin: string; userId: string };
export type ResourceState<T = unknown> = {
  data: T | null;
  loading: boolean;
  refreshing: boolean;
  saved: boolean;
  error: string | null;
  /** The last load was our own server's 404: the thing this view reads no longer exists. */
  notFound?: boolean;
  /** For a view with a `degraded` hook: when the server answered the good copy shown; null if what is shown is not one. */
  goodAt?: number | null;
  /**
   * For a view with a `degraded` hook: set while what is shown is being read again because the server
   * could not make one of its reads (#4522), whether that is the good copy held or, once the hold has
   * ended, the lesser answer. The number names the episode and stays until a whole answer arrives.
   * Null while `error` is set.
   */
  rereading?: number | null;
};
const empty: ResourceState = {
  data: null,
  loading: true,
  refreshing: false,
  saved: false,
  error: null,
};
/**
 * How long a good copy outranks answers the server marked as missing a part (#4497). A failed read is
 * usually over in seconds; half an hour covers a bad spell without leaving a morning's budget on screen
 * all day when one read never recovers.
 */
export const HELD_COPY_MS = 30 * 60_000;
/** The views whose last invalidation is remembered, for a reader that trusts only copies saved since (#4996). */
const MARKED_PATHS = ['/api/day-log', '/api/exercise-history', '/api/workout-data'];
// Under the saved views' prefix, so it goes out in the same batch as the epoch.
const MARKS_KEY = 'workout-resource-invalidated.v1';
const APPLIED_KEY = 'workout-history-applied.v1';
/** A confirmed history change and when it was confirmed; one kept by an earlier build has no time. */
export type AppliedHistory = HistoryOperation & { confirmedAt?: number };
const APPLIED_KEPT = 200;
type Marks = Record<string, { epoch: number; at: number }>;
// Across instances, so an episode after an account switch is never mistaken for an earlier one.
let episodes = 0;

/** Old saved copies removed in one transaction: small enough that a screen read waits briefly behind it. */
export const REMOVE_BATCH = 100;

export const emptyResource = <T>(): ResourceState<T> => empty as ResourceState<T>;
type Entry = {
  spec: Omit<ResourceSpec<unknown>, 'cache'>;
  cache?: (data: unknown) => boolean;
  keep?: ResourceSpec<unknown>['keep'];
  degraded?: (data: unknown) => boolean;
  holdWithinDay?: boolean;
  writeEndsHold?: boolean;
  /** A degraded answer was set aside for the good copy held: read again on the next retry pass. */
  rereading: boolean;
  /** The episode `rereading` belongs to, for `ResourceState.rereading`. */
  episode: number | null;
  /** When the good copy now shown was answered by the server; null when what is shown is not one. */
  goodAt: number | null;
  /** When the server answered what is shown, from disk or just now; null when that is not known. */
  readAt: number | null;
  /**
   * Counts the person's own writes to this view (`invalidate`, `replace`, `forget`; not a background
   * `invalidate`). A view with `writeEndsHold` holds its good copy only while this is unchanged since the
   * copy was taken (`goodHoldRevision`).
   */
  holdRevision: number;
  goodHoldRevision: number;
  /** The notice on screen came from a failed read (not from a failed save, which a later read does not undo). */
  readFailed: boolean;
  /** The failed read could succeed later (a refusal of the request itself, or a schema failure, never will). */
  readRetryable: boolean;
  /** The one-minute pass is re-reading this view behind its notice: the notice stays up, no spinner. */
  quietRetry?: boolean;
  state: ResourceState;
  policy: RefreshPolicy;
  request: Promise<void> | null;
  hydrated: boolean;
  revision: number;
  localOnly: boolean;
  queued: boolean;
  queuedManual: boolean;
  denied: boolean;
};

/** A failed read that asking again will not change: the request itself was refused, or the answer is unreadable. */
function isUnretryableRead(error: unknown) {
  if (error instanceof ZodError) return true;
  if (!(error instanceof ApiError)) return false;
  return error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status);
}

export function resourceKey(spec: Pick<ResourceSpec<unknown>, 'path' | 'query' | 'partition'>) {
  return JSON.stringify([
    spec.path,
    Object.entries(spec.query ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    ...(spec.partition === undefined ? [] : [spec.partition]),
  ]);
}

/** A queued write was dropped before it was sent because the screen that asked for it had closed. */
export class WriteNotSent extends Error {
  constructor() {
    super('The screen was closed before this was sent.');
    this.name = 'WriteNotSent';
  }
}
export class WorkoutResources {
  private entries = new Map<string, Entry>();
  // Mounted readers per entry key (#4427). `refreshVisible` re-reads only what one is watching; the
  // rest stay expired and load when a reader next mounts. Kept apart from `entries` so watching a
  // view never creates an entry, and so never makes a load happen that would not have.
  private readers = new Map<string, number>();
  private claims = new Map<string, number>();
  private peeks = new Map<string, number>();
  private listeners = new Set<() => void>();
  private invalidationListeners = new Set<(paths: string[]) => void>();
  private generation = 0;
  private writes: Promise<unknown> = Promise.resolve();
  private invalidationWrites: Promise<unknown> = Promise.resolve();
  // The cache epoch is read from storage once and then kept here; `invalidate` bumps both (#4340).
  private epoch: Promise<number> | null = null;
  private mediaRequests = new Map<string, Promise<string>>();
  readonly changes: TrainingStore;
  // Saved views persist in one batch per short window, and reads in one tick go out together (#4707).
  private storage: BatchedStorage;
  constructor(
    storage: ScopedStorage,
    readonly connection: AccountConnection,
    private now = Date.now,
    uuid: () => string = () => globalThis.crypto.randomUUID(),
    onTrainingSynced = () => {},
  ) {
    this.storage = new BatchedStorage(storage, (key) => key.startsWith('workout-resource'));
    this.changes = new TrainingStore(
      this.storage,
      queueConnection(connection, 'training'),
      uuid,
      (confirmed, mutated) => {
        for (const entry of this.entries.values()) {
          const data = this.changes.data(entry.spec.path);
          if (data !== undefined && !entry.denied) {
            this.publish(entry, {
              ...entry.state,
              data: entry.spec.schema.parse(data),
              loading: false,
              saved: true,
              error:
                entry.state.error && entry.state.data === null
                  ? 'Could not refresh this view. Showing changes saved on this phone.'
                  : entry.state.error,
            });
          }
        }
        if (mutated) {
          this.invalidate([
            '/api/workout-templates',
            '/api/injuries',
            '/api/workout-data',
            '/api/ai-periodization',
            '/api/next-session',
            '/api/program-week',
            '/api/phase-sets',
          ]);
        }
        if (confirmed) {
          onTrainingSynced();
          void this.refreshVisible();
        }
      },
      now,
    );
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(entry: Entry, state: ResourceState) {
    if (!entry.rereading) entry.episode = null;
    else entry.episode ??= ++episodes;
    entry.state = entry.degraded
      ? {
          ...state,
          goodAt: entry.goodAt,
          // A failed read says so itself, and a spinner beside it would turn for as long as it fails.
          rereading: state.data === null || state.error ? null : entry.episode,
        }
      : state;
    this.listeners.forEach((listener) => listener());
  }
  subscribeInvalidation = (listener: (paths: string[]) => void) => {
    this.invalidationListeners.add(listener);
    return () => {
      this.invalidationListeners.delete(listener);
    };
  };
  state<T>(spec: ResourceSpec<T>): ResourceState<T> {
    return (this.entries.get(resourceKey(spec))?.state ?? empty) as ResourceState<T>;
  }
  /** Holds an answer still within its lifetime, with no read of it under way (#5323). */
  isCurrent<T>(spec: ResourceSpec<T>): boolean {
    const entry = this.entries.get(resourceKey(spec));
    return !!entry && entry.hydrated && !entry.request && entry.policy.isFresh();
  }
  /** When the server answered the data this view holds (#4996), for a figure that belongs to a period. */
  readAt<T>(spec: ResourceSpec<T>): number | null {
    return this.entries.get(resourceKey(spec))?.readAt ?? null;
  }
  /**
   * The good copy this view is showing, for a caller that must build on the same figures the screen
   * shows (Start, #4557). Null unless the copy is unmarked, taken the same local day, under HELD_COPY_MS
   * old, and not older than the person's last write to the view. Never reads the network or the disk.
   */
  heldGoodCopy<T>(spec: ResourceSpec<T>): T | null {
    try {
      const entry = this.entries.get(resourceKey(spec));
      if (!entry || !entry.degraded || entry.state.data === null || entry.goodAt === null) return null;
      if (entry.degraded(entry.state.data)) return null;
      if (entry.writeEndsHold && entry.goodHoldRevision !== entry.holdRevision) return null;
      const age = this.now() - entry.goodAt;
      if (age < 0 || age > HELD_COPY_MS) return null;
      if (entry.holdWithinDay && !this.sameLocalDay(entry.goodAt, this.now())) return null;
      return entry.state.data as T;
    } catch {
      return null;
    }
  }
  private entry<T>(spec: ResourceSpec<T>) {
    const key = resourceKey(spec);
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        spec: {
          path: spec.path,
          query: spec.query,
          schema: spec.schema,
          ttl: spec.ttl,
          partition: spec.partition,
          sweep: spec.sweep,
          deniedMessage: spec.deniedMessage,
        },
        cache: spec.cache ? (data) => spec.cache!(spec.schema.parse(data)) : undefined,
        degraded: spec.degraded ? (data) => spec.degraded!(spec.schema.parse(data)) : undefined,
        keep: spec.keep,
        holdWithinDay: spec.holdWithinDay,
        writeEndsHold: spec.writeEndsHold,
        rereading: false,
        episode: null,
        goodAt: null,
        readAt: null,
        holdRevision: 0,
        goodHoldRevision: 0,
        readFailed: false,
        readRetryable: false,
        state: empty,
        policy: new RefreshPolicy(this.now, spec.ttl ?? 300_000),
        request: null,
        hydrated: false,
        revision: 0,
        localOnly: false,
        queued: false,
        queuedManual: false,
        denied: false,
      };
      this.entries.set(key, entry);
    }
    // An entry made to forget a view carries no rule of its own; the next reader's spec gives it one.
    entry.keep ??= spec.keep;
    return entry;
  }
  private readEpoch(): Promise<number> {
    if (!this.epoch) {
      const read = this.storage
        .get('workout-resource-epoch.v1')
        .then((value) => Number(value) || 0);
      this.epoch = read;
      // A failed read is not remembered, so the next load tries again.
      read.catch(() => {
        if (this.epoch === read) {
          this.epoch = null;
        }
      });
    }
    return this.epoch;
  }
  // Counts the person's own writes across restarts, apart from `workout-resource-epoch.v1`, which a
  // background invalidation moves too. A saved copy records both; only this one ends a download's hold.
  private holdEpoch: Promise<number> | null = null;
  /** How many writes the person has made, persisted; a background invalidation does not count. */
  async writeCount() {
    await this.invalidationWrites;
    return this.readHoldEpoch();
  }
  private readHoldEpoch(): Promise<number> {
    if (!this.holdEpoch) {
      const read = this.storage
        .get('workout-resource-hold-epoch.v1')
        .then((value) => Number(value) || 0);
      this.holdEpoch = read;
      read.catch(() => {
        if (this.holdEpoch === read) {
          this.holdEpoch = null;
        }
      });
    }
    return this.holdEpoch;
  }
  /**
   * Nobody is reading this view for real now, so nothing refreshes it: no mounted reader has its read
   * enabled, and one is only peeking at the phone's copy, or the last read asked was a peek.
   */
  private peekedOnly(entry: Entry) {
    const key = resourceKey(entry.spec);
    return !this.claims.get(key) && (entry.localOnly || this.peeks.has(key));
  }
  /**
   * Counts a mounted reader of `spec` until the returned function is called: one that reads it from
   * the server (`enabled`), or one that only peeks. A direct `load` counts as neither.
   */
  claim<T>(spec: Pick<ResourceSpec<T>, 'path' | 'query' | 'partition'>, enabled = true): () => void {
    const counts = enabled ? this.claims : this.peeks;
    const key = resourceKey(spec);
    const generation = this.generation;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      // As `watch`: `cancel` forgot every count.
      if (released || generation !== this.generation) return;
      released = true;
      const left = (counts.get(key) ?? 1) - 1;
      if (left > 0) counts.set(key, left);
      else counts.delete(key);
    };
  }
  load<T>(spec: ResourceSpec<T>, manual = false, localOnly = false): Promise<void> {
    const entry = this.entry(spec);
    if (entry.request) {
      if (!localOnly && entry.localOnly) {
        entry.queued = true;
        entry.queuedManual ||= manual;
      }
      return entry.request;
    }
    entry.localOnly = localOnly;
    if (!manual && entry.hydrated && !entry.policy.shouldRefresh()) {
      return Promise.resolve();
    }
    const generation = this.generation;
    const revision = entry.revision;
    entry.request = this.fetch(entry, generation, manual, localOnly).finally(() => {
      if (generation === this.generation) {
        entry.request = null;
        if (revision !== entry.revision || entry.queued) {
          const manual = entry.queuedManual;
          entry.queued = false;
          entry.queuedManual = false;
          return this.load(entry.spec, manual);
        }
      }
    });
    return entry.request;
  }
  private async fetch(entry: Entry, generation: number, manual: boolean, localOnly: boolean) {
    const key = `workout-resource.v1:${resourceKey(entry.spec)}`;
    const revision = entry.revision;
    // Asked before the outbox is read, so storage answers the outbox and both epochs in one read.
    const epochs = (async (): Promise<[number, number]> => {
      await this.invalidationWrites;
      const [epoch, hold] = await Promise.allSettled([this.readEpoch(), this.readHoldEpoch()]);
      if (epoch.status === 'rejected') throw epoch.reason;
      if (hold.status === 'rejected') throw hold.reason;
      return [epoch.value, hold.value];
    })();
    epochs.catch(() => {});
    try {
      await this.changes.initialize();
    } catch (failure) {
      if (generation === this.generation) {
        this.publish(entry, {
          ...entry.state,
          loading: false,
          refreshing: false,
          error: failureNotice(
            'Could not open saved training changes. Existing changes have been preserved.',
            failure,
          ),
        });
      }
      return;
    }
    if (generation !== this.generation) {
      return;
    }
    const local = this.changes.data(entry.spec.path);
    if (local !== undefined && !entry.denied) {
      this.publish(entry, {
        ...entry.state,
        data: entry.spec.schema.parse(local),
        loading: false,
        saved: true,
      });
    }
    let cacheEpoch = -1;
    let holdEpoch = 0;
    try {
      [cacheEpoch, holdEpoch] = await epochs;
    } catch (failure) {
      reportError(failure);
    }
    if (generation !== this.generation) {
      return;
    }
    if (!entry.hydrated) {
      // A write that lands while the saved row is being read ends the hold too (see `written` below).
      const holdRevisionAtStart = entry.holdRevision;
      try {
        const raw = await this.storage.get(key);
        if (generation !== this.generation) {
          return;
        }
        if (raw) {
          const saved = JSON.parse(raw);
          if (
            saved.origin === this.connection.origin &&
            saved.userId === this.connection.userId &&
            Number.isFinite(saved.savedAt)
          ) {
            const data = entry.spec.schema.parse(saved.data);
            await this.changes.seed(entry.spec.path, data);
            // A saved copy the server had marked as missing a part (#4497) is shown, but is never
            // fresh: it is read again at once rather than trusted for the view's whole lifetime.
            const partial = entry.degraded?.(data) ?? false;
            if (partial) {
              entry.rereading = true;
            } else if (
              entry.revision === 0 &&
              cacheEpoch >= 0 &&
              (saved.cacheEpoch ?? 0) === cacheEpoch
            ) {
              entry.policy.succeeded(saved.savedAt);
            }
            if (entry.degraded) {
              // A view the person's own write ends the hold of is not held from a copy saved before
              // their last write: the persisted write count has moved since. Otherwise a restart, or
              // a write that landed before this view was first read, would hold the pre-write copy
              // against a marked answer that already has their change in it (#4554 review).
              const written =
                !!entry.writeEndsHold &&
                ((saved.holdEpoch ?? 0) !== holdEpoch || entry.holdRevision !== holdRevisionAtStart);
              entry.goodAt = partial || written ? null : saved.savedAt;
              entry.goodHoldRevision = entry.holdRevision;
            }
            // Only a view the outbox overlays has a second copy to check; otherwise `data` is the
            // value just parsed.
            const overlaid = this.changes.data(entry.spec.path);
            entry.readAt = saved.savedAt;
            this.publish(entry, {
              data: overlaid === undefined ? data : entry.spec.schema.parse(overlaid),
              loading: false,
              refreshing: false,
              saved: true,
              error: null,
            });
          }
        }
      } catch (failure) {
        reportError(failure, { apiPath: entry.spec.path });
      }
      if (generation !== this.generation) {
        return;
      }
      entry.hydrated = true;
      if (!manual && !entry.policy.shouldRefresh()) {
        return;
      }
    }
    if (localOnly) {
      this.publish(entry, { ...entry.state, loading: false });
      return;
    }
    this.publish(entry, {
      ...entry.state,
      // A view with nothing to show spins while it is read. Not when the one-minute pass is quietly
      // trying a refused read again: the notice and its Retry button stay where they are, so a
      // screen does not flip to a spinner and back every time the pass comes round (#4580).
      loading: entry.state.data === null && (manual || !(entry.quietRetry && entry.state.error)),
      refreshing: manual,
      error: manual ? null : entry.state.error,
    });
    try {
      const trainingRevision = this.changes.revision(entry.spec.path);
      const sweptAtStart = this.sweepCount;
      const data = entry.spec.schema.parse(
        await this.connection.get(entry.spec.path, entry.spec.query),
      );
      if (generation !== this.generation) {
        return;
      }
      if (revision !== entry.revision) {
        return;
      }
      // #4497. An answer missing a part of itself must not push a good copy of this day down: keep the
      // copy shown and saved, and read again through the view's own backoff and the retry pass.
      // Only for a while: a read that keeps failing must not freeze the day's figures at an old copy, so
      // once the good copy is older than HELD_COPY_MS the newer answer takes its place, mark and all.
      if (
        entry.degraded?.(data) &&
        entry.state.data !== null &&
        !entry.degraded(entry.state.data) &&
        entry.goodAt !== null &&
        // A view that lists what the person did: their own write (invalidate, replace, forget) after this
        // copy was taken ended the hold, so the new answer shows even when it is marked. A background
        // invalidation never counts, and a figure view is held through a write as `main` does.
        (!entry.writeEndsHold || entry.goodHoldRevision === entry.holdRevision) &&
        (!entry.holdWithinDay || this.sameLocalDay(entry.goodAt, this.now())) &&
        // A clock set back gives a negative age: that copy is not held, or it would be for however far
        // the clock moved.
        this.now() - entry.goodAt >= 0 &&
        this.now() - entry.goodAt <= HELD_COPY_MS
      ) {
        entry.policy.failed();
        entry.rereading = true;
        // The server answered, so a "could not update" notice from an earlier failed read no longer
        // holds. A "could not save" notice stays: this branch saves nothing, so it is still true.
        const error = entry.readFailed ? null : entry.state.error;
        entry.readFailed = false;
        this.publish(entry, { ...entry.state, loading: false, refreshing: false, error });
        return;
      }
      entry.readFailed = false;
      // With no good copy to keep, the lesser answer is shown and saved, as before, but it is not a
      // success: it is read again through the same backoff instead of standing for five minutes.
      const partial = entry.degraded?.(data) ?? false;
      entry.rereading = partial;
      let error: string | null = null;
      let savedCopy = false;
      try {
        // #4511. An answer for a date that a later date's sweep overtook while it was in flight is shown
        // but not saved: the sweep already ran, so its copy would stay until the next date's. A date
        // opened on purpose starts after that sweep and is saved as usual.
        const view = datedView(entry.spec);
        const latest = view && this.latestSwept.get(view.view);
        const late = !!latest && latest.date > view.date && latest.count > sweptAtStart;
        const kept = !entry.keep || (await this.isKept(entry.keep));
        // Switching a screen off while that was asked has forgotten the view: do not write it back.
        if (generation !== this.generation || revision !== entry.revision) return;
        if (!kept) {
          await this.storage.remove(key);
        } else if (!late && (!entry.cache || entry.cache(data))) {
          await this.storage.set(
            key,
            JSON.stringify({
              origin: this.connection.origin,
              userId: this.connection.userId,
              savedAt: this.now(),
              cacheEpoch,
              holdEpoch,
              data,
            }),
          );
          // Only a saved copy sweeps: a view that chose not to save must keep the copy it has.
          savedCopy = true;
        }
      } catch (failure) {
        error = failureNotice('Loaded, but could not save this view for offline use.', failure);
      }
      if (generation !== this.generation) {
        return;
      }
      if (revision === entry.revision) {
        if (partial) entry.policy.failed();
        else entry.policy.succeeded();
      }
      await this.changes.mergeRemote(entry.spec.path, data, trainingRevision);
      if (generation !== this.generation || revision !== entry.revision) {
        return;
      }
      // Only once this answer is the one shown.
      if (entry.degraded) {
        entry.goodAt = partial ? null : this.now();
        entry.goodHoldRevision = entry.holdRevision;
      }
      entry.denied = false;
      entry.readAt = this.now();
      this.publish(entry, {
        data: entry.spec.schema.parse(this.changes.data(entry.spec.path) ?? data),
        loading: false,
        refreshing: false,
        saved: this.changes.pendingFor(entry.spec.path).length > 0,
        error,
      });
      // After the screen has its data, never before: old copies go quietly.
      if (savedCopy) this.sweepAfterSave(entry.spec);
    } catch (error) {
      if (generation !== this.generation) {
        return;
      }
      const denied = isAuthRefusal(error);
      if (denied) {
        entry.denied = true;
      }
      entry.policy.failed();
      entry.readFailed = true;
      entry.readRetryable = !isUnretryableRead(error);
      this.publish(entry, {
        ...entry.state,
        data: denied ? null : entry.state.data,
        loading: false,
        refreshing: false,
        saved: entry.state.data !== null,
        notFound: error instanceof ApiError && error.status === 404 && error.validation,
        error: denied
          ? // `deniedMessage` names a 403 (e.g. "Owner only."); a 401 is an expired sign-in, never that.
            ((error.status === 403 ? entry.spec.deniedMessage : undefined) ??
            'Check your account to access this view.')
          : aiFailureText(
              error,
              failureNotice(
                entry.state.data
                  ? 'Could not update this view. Showing saved data.'
                  : 'Could not load this view. Check your connection and retry.',
                error,
                { apiPath: entry.spec.path },
              ),
            ),
      });
    }
  }
  async replace<T>(spec: ResourceSpec<T>, value: T) {
    const generation = this.generation,
      entry = this.entry(spec),
      data = spec.schema.parse(value);
    entry.revision++;
    entry.holdRevision++;
    entry.hydrated = true;
    entry.policy.invalidate();
    entry.rereading = false;
    this.publish(entry, { data, loading: false, refreshing: false, saved: true, error: null });
    if (entry.cache && !entry.cache(data)) {
      return;
    }
    if (entry.keep && !(await this.isKept(entry.keep))) {
      await this.storage.remove(`workout-resource.v1:${resourceKey(spec)}`);
      return;
    }
    await this.invalidationWrites;
    if (generation !== this.generation) {
      return;
    }
    const cacheEpoch = await this.readEpoch();
    if (generation !== this.generation) {
      return;
    }
    await this.storage.set(
      `workout-resource.v1:${resourceKey(spec)}`,
      JSON.stringify({
        origin: this.connection.origin,
        userId: this.connection.userId,
        savedAt: 0,
        cacheEpoch,
        holdEpoch: await this.readHoldEpoch(),
        data,
      }),
    );
  }
  private isKept(keep: NonNullable<ResourceSpec<unknown>['keep']>) {
    return keep({ storage: this.storage, origin: this.connection.origin, userId: this.connection.userId });
  }
  private sweeps = new Set<Promise<void>>();
  private retired = false;
  // The saved views already swept this session, by key (which holds the date). A view refreshes every
  // few minutes and listing saved keys scans the whole store, so each view is swept once per date.
  private swept = new Set<string>();
  // The newest date swept per view this session, and how many sweeps had started by then (#4511).
  private latestSwept = new Map<string, { date: string; count: number }>();
  private sweepCount = 0;
  /** Resolves when the sweeps started so far are done. A sweep never blocks a read; tests wait on this. */
  async sweepsSettled() {
    while (this.sweeps.size) await Promise.all([...this.sweeps]);
  }
  private sweepAfterSave(spec: Entry['spec']) {
    const view = datedView(spec);
    this.sweepCount += 1;
    if (view && (this.latestSwept.get(view.view)?.date ?? '') < view.date) {
      this.latestSwept.set(view.view, { date: view.date, count: this.sweepCount });
    }
    const run: Promise<void> = this.sweepOldCopies(spec)
      .catch(reportError)
      .finally(() => this.sweeps.delete(run));
    this.sweeps.add(run);
  }
  // One copy that cannot be removed does not stop the rest; the first failure is thrown at the end.
  private async removeSaved(entryKeys: string[]) {
    // #4511. Old copies go a batch at a time, each batch one transaction, not one statement each on
    // the queue the screens read through. The batch is capped: a screen opened meanwhile waits for one
    // batch at most, and an app closed half way keeps the batches already done. A batch lands whole or
    // not at all; if it fails, its copies go one by one, which removes what it can.
    let failure: unknown;
    let failed = false;
    for (let at = 0; at < entryKeys.length; at += REMOVE_BATCH) {
      const batch = entryKeys.slice(at, at + REMOVE_BATCH);
      if (batch.length > 1 && this.storage.setMany) {
        try {
          await this.storage.setMany(batch.map((key) => [`workout-resource.v1:${key}`, null]));
          for (const entryKey of batch) if (!this.readers.has(entryKey)) this.entries.delete(entryKey);
          continue;
        } catch {}
      }
      for (const entryKey of batch) {
        try {
          await this.storage.remove(`workout-resource.v1:${entryKey}`);
          if (!this.readers.has(entryKey)) this.entries.delete(entryKey);
        } catch (error) {
          if (!failed) failure = error;
          failed = true;
        }
      }
    }
    if (failed) throw failure;
  }
  private async savedEntryKeys(path: string) {
    const prefix = 'workout-resource.v1:';
    return (await this.storage.keys!(`${prefix}${pathPrefix(path)}`)).map((key) =>
      key.slice(prefix.length),
    );
  }
  /**
   * Every saved copy of a path that belongs to this account, read from the phone in one go: nothing is
   * requested. A copy that does not parse is left out. `current` is false for a copy saved before the
   * last invalidation of its path.
   */
  async savedViews<T>(
    path: string,
    schema: ZodType<T>,
  ): Promise<{ query: Record<string, string>; data: T; savedAt: number; current: boolean }[]> {
    if (!this.storage.keys) return [];
    const mark = await this.invalidation(path);
    const keys = await this.savedEntryKeys(path);
    const stored = keys.map((key) => `workout-resource.v1:${key}`);
    const values = this.storage.getMany
      ? await this.storage.getMany(stored)
      : new Map(await Promise.all(stored.map(async (key) => [key, await this.storage.get(key)] as const)));
    return keys.flatMap((key, index) => {
      try {
        const saved = JSON.parse(values.get(stored[index]) ?? '');
        if (saved.origin !== this.connection.origin || saved.userId !== this.connection.userId) return [];
        const [, query] = JSON.parse(key) as [string, [string, string][]];
        return [{
          query: Object.fromEntries(query),
          data: schema.parse(saved.data),
          savedAt: Number(saved.savedAt) || 0,
          current: (saved.cacheEpoch ?? 0) >= mark.epoch,
        }];
      } catch {
        return [];
      }
    });
  }
  private marks: Marks | null = null;
  /**
   * When each marked path was last invalidated. A path with no record (the first run of a build that
   * keeps one) is taken as invalidated by whatever was invalidated last, as nothing says which it was.
   */
  private async readMarks(): Promise<Marks> {
    if (this.marks) return this.marks;
    const raw = await this.storage.get(MARKS_KEY);
    const marks: Marks = raw ? (JSON.parse(raw) as Marks) : {};
    const missing = MARKED_PATHS.filter((path) => !marks[path]);
    if (missing.length) {
      const epoch = await this.readEpoch();
      for (const path of missing) marks[path] = { epoch, at: 0 };
      // Not awaited: an invalidation is not made to wait a turn for it.
      void this.storage.set(MARKS_KEY, JSON.stringify(marks)).catch(reportError);
    }
    this.marks ??= marks;
    return this.marks;
  }
  /** The last invalidation of a marked path, after any still being written down. */
  async invalidation(path: string): Promise<{ epoch: number; at: number }> {
    const read = this.invalidationWrites.then(() => this.readMarks());
    this.invalidationWrites = read.then(() => undefined, () => undefined);
    return (await read)[path] ?? { epoch: 0, at: 0 };
  }
  /** The history edits and deletes the server has confirmed, for what this phone still holds unedited. */
  async appliedHistory(): Promise<AppliedHistory[]> {
    const raw = await this.storage.get(APPLIED_KEY);
    return raw ? (JSON.parse(raw) as AppliedHistory[]) : [];
  }
  /**
   * A superseded change is not kept, and neither are earlier ones for the same log: the server holds a
   * copy newer than all of them (#5035).
   */
  async rememberHistory(change: HistoryOperation, superseded = false) {
    if (change.domain === 'activity_logs') return;
    const applied = await this.appliedHistory();
    const log = change.payload.exerciseLogId;
    const kept = superseded
      ? applied.filter((operation) => log === undefined || operation.payload.exerciseLogId !== log)
      : [...applied, { ...change, confirmedAt: this.now() }].slice(-APPLIED_KEPT);
    await this.storage.set(APPLIED_KEY, JSON.stringify(kept));
  }
  // Each step is its own try, so one failing leaves the rest to run and the new copy untouched.
  private async sweepOldCopies(spec: Entry['spec']) {
    if (!this.storage.keys) return;
    const own = resourceKey(spec);
    // A view on no list has nothing to sweep, so it is not remembered either (#4511).
    if ((spec.sweep || datedView(spec)) && !this.swept.has(own)) {
      // Marked first so two refreshes of one view do not both list the store; unmarked if a step fails,
      // so the next saved copy tries again.
      this.swept.add(own);
      const retry = (error: unknown) => {
        this.swept.delete(own);
        reportError(error);
      };
      if (spec.sweep) {
        await this.sweepSaved(spec.sweep, own).catch(retry);
      }
      await this.savedEntryKeys(spec.path)
        .then((keys) => this.removeSaved(staleCopies(spec, keys)))
        .catch(retry);
    }
    if (this.retired) return;
    this.retired = true;
    for (const path of RETIRED_PATHS) {
      await this.savedEntryKeys(path)
        // A copy this session has loaded is a view someone reads: never retired.
        .then((keys) =>
          this.removeSaved(retiredCopies(path, keys).filter((key) => !this.entries.has(key))),
        )
        .catch(reportError);
    }
  }
  // Removes every saved copy of the given views except `keep`: the same view under another date,
  // or an older shape of it under another query. A copy that cannot be listed stays.
  private async sweepSaved(views: Pick<ResourceSpec<unknown>, 'path' | 'query'>[], keep: string) {
    if (!this.storage.keys) return;
    const kept = `workout-resource.v1:${keep}`;
    for (const view of views) {
      // The key without its partition ends in `]`; what follows the query in a dated key is `,"date"]`.
      const prefix = `workout-resource.v1:${resourceKey(view).slice(0, -1)},`;
      for (const saved of await this.storage.keys(prefix)) {
        if (saved === kept) continue;
        await this.storage.remove(saved);
        const entryKey = saved.slice('workout-resource.v1:'.length);
        if (!this.readers.has(entryKey)) this.entries.delete(entryKey);
      }
    }
  }
  // Saves a view for offline use without registering it as visible, so a long history download
  // does not make `refreshVisible` re-read hundreds of past days on every app open. Throws when
  // the read or the save fails, so the caller keeps its cursor on this view. Resolves false when a
  // newer local change or read of the view overtook it and nothing was saved.
  //
  // `afterWrite` is for the re-save that follows the person's own edit or delete: that answer is by
  // definition newer than any saved copy, so it is taken even when marked. A restore, which has no write
  // behind it, keeps the hold (#4547).
  async download<T>(spec: ResourceSpec<T>, { afterWrite = false }: { afterWrite?: boolean } = {}): Promise<boolean> {
    if (this.changes.tracks(spec.path)) {
      throw new Error('Training changes overlay this view; load it instead.');
    }
    const generation = this.generation;
    const key = resourceKey(spec);
    const revision = this.entries.get(key)?.revision;
    await this.invalidationWrites;
    const cacheEpoch = await this.readEpoch();
    const holdEpoch = await this.readHoldEpoch();
    const data = spec.schema.parse(await this.connection.get(spec.path, spec.query));
    if (generation !== this.generation) {
      throw new Error('The account changed.');
    }
    const entry = this.entries.get(key);
    // A local change or a newer read of this view landed while it downloaded: keep that one.
    if ((entry && entry.revision !== revision) || entry?.request) {
      return false;
    }
    if (spec.cache && !spec.cache(data)) {
      return false;
    }
    // #4547. The same rule as a load: a marked answer never writes over a good saved copy held for
    // under HELD_COPY_MS, and the caller reads again. For a view that lists what the person did, their
    // own write since that copy was saved ended the hold, so then the new answer is saved even when marked.
    if (!afterWrite && spec.degraded?.(data) && (await this.holdsGoodCopy(spec, key, holdEpoch))) {
      return false;
    }
    await this.storage.set(
      `workout-resource.v1:${key}`,
      JSON.stringify({
        origin: this.connection.origin,
        userId: this.connection.userId,
        savedAt: this.now(),
        cacheEpoch,
        holdEpoch,
        data,
      }),
    );
    if (generation !== this.generation || !entry || entry.revision !== revision) {
      return true;
    }
    entry.hydrated = true;
    entry.policy.succeeded();
    const at = this.now();
    entry.readAt = at;
    const partial = spec.degraded?.(data) ?? false;
    entry.rereading = partial;
    // #5166. The hold is measured from the answer now shown, as after a load: this one if it is whole,
    // none if it is marked. So a download only ever makes the held copy newer.
    if (entry.degraded) {
      entry.goodAt = partial ? null : at;
      entry.goodHoldRevision = entry.holdRevision;
    }
    this.publish(entry, { data, loading: false, refreshing: false, saved: false, error: null });
    return true;
  }
  /** Whether two instants fall on one local day in the account's zone; false when that cannot be told. */
  private sameLocalDay(a: number, b: number) {
    try {
      const timezone = this.connection.timezone ?? undefined;
      return toAestDay(new Date(a), timezone) === toAestDay(new Date(b), timezone);
    } catch {
      return false;
    }
  }
  /**
   * True when the saved copy of this view is a good one, not older than HELD_COPY_MS and, for a view
   * where a write ends the hold, taken after the person's last write.
   */
  private async holdsGoodCopy<T>(spec: ResourceSpec<T>, key: string, holdEpoch: number) {
    try {
      const raw = await this.storage.get(`workout-resource.v1:${key}`);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      if (
        saved.origin !== this.connection.origin ||
        saved.userId !== this.connection.userId ||
        !Number.isFinite(saved.savedAt) ||
        (spec.writeEndsHold && (saved.holdEpoch ?? 0) !== holdEpoch)
      ) {
        return false;
      }
      const age = this.now() - saved.savedAt;
      if (age < 0 || age > HELD_COPY_MS) return false;
      if (spec.holdWithinDay && !this.sameLocalDay(saved.savedAt, this.now())) return false;
      return !spec.degraded!(spec.schema.parse(saved.data));
    } catch {
      return false;
    }
  }
  // After an edit to a saved view uploads, the outbox stops laying it over that view, so the saved
  // copy must already hold the edit. Read it again, or drop the copy when that fails: a day that
  // is missing offline is better than one showing an exercise that was deleted.
  async resave<T>(spec: ResourceSpec<T>) {
    let saved = false;
    try {
      saved = await this.download(spec, { afterWrite: true });
    } catch {}
    if (!saved) {
      await this.storage.remove(`workout-resource.v1:${resourceKey(spec)}`).catch(() => undefined);
    }
  }
  async forget<T>(spec: ResourceSpec<T>) {
    const entry = this.entry(spec);
    entry.revision++;
    entry.holdRevision++;
    entry.hydrated = true;
    entry.policy.invalidate();
    entry.readAt = null;
    this.publish(entry, {
      data: null,
      loading: false,
      refreshing: false,
      saved: false,
      error: null,
    });
    await this.storage.remove(`workout-resource.v1:${resourceKey(spec)}`);
  }
  /**
   * Removes every saved copy of the given views, whatever date each was saved under (a view keyed by day
   * leaves one per day it was opened), and clears what is held in memory for them. For a screen that
   * is switched off and so should leave nothing of its data on the phone.
   */
  async forgetViews(
    views: (Pick<ResourceSpec<unknown>, 'path' | 'query'> & {
      /** Instead of one query: every saved copy under `path` whose query this accepts (a month read, whichever month). */
      queryMatches?: (query: Record<string, string>) => boolean;
    })[],
  ) {
    for (const view of views) {
      const keys = new Set<string>();
      if (view.queryMatches) {
        if (this.storage.keys) {
          for (const key of await this.savedEntryKeys(view.path)) {
            const parts = JSON.parse(key) as [string, [string, string][], string?];
            if (parts[0] === view.path && view.queryMatches(Object.fromEntries(parts[1]))) keys.add(key);
          }
        }
      } else {
        const exact = resourceKey(view);
        const dated = `${exact.slice(0, -1)},`;
        keys.add(exact);
        if (this.storage.keys) {
          for (const key of await this.savedEntryKeys(view.path)) {
            if (key === exact || key.startsWith(dated)) keys.add(key);
          }
        }
      }
      for (const key of keys) {
        const parts = JSON.parse(key) as [string, [string, string][], string?];
        await this.forget({
          path: parts[0],
          query: Object.fromEntries(parts[1]),
          partition: parts[2],
          schema: z.unknown(),
        });
        if (!this.readers.has(key)) this.entries.delete(key);
      }
    }
  }
  /**
   * Drops what is held in memory for a view that no mounted reader is showing, and nothing else: no saved
   * copy is touched and no state is published. For a view that is never saved (`cache` off) and must be
   * read afresh on the next visit. It is synchronous, so a reader that mounts straight afterwards starts
   * from a new entry and reads it, rather than being blanked by a late reset (#4834).
   */
  dropUnread(spec: Pick<ResourceSpec<unknown>, 'path' | 'query' | 'partition'>) {
    const key = resourceKey(spec);
    if (!this.readers.has(key)) this.entries.delete(key);
  }
  /**
   * Registers a mounted reader of `spec` until the returned function is called. A hook that shows
   * an entry calls this from its effect, so `refreshVisible` knows the view is on screen.
   */
  watch<T>(spec: Pick<ResourceSpec<T>, 'path' | 'query' | 'partition'>): () => void {
    const key = resourceKey(spec);
    const generation = this.generation;
    this.readers.set(key, (this.readers.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      // `cancel` forgot every count; a reader of a closed account has nothing left to lower.
      if (released || generation !== this.generation) {
        return;
      }
      released = true;
      const left = (this.readers.get(key) ?? 1) - 1;
      if (left > 0) {
        this.readers.set(key, left);
      } else {
        this.readers.delete(key);
      }
    };
  }
  /**
   * Expires every entry under `paths`, at any query or date, except those `keep` names. A caller
   * whose change cannot alter an entry (a logged food and a food search) passes `keep`, so that
   * entry is neither expired nor re-read.
   *
   * `background` is for a caller nobody asked for (a health import, a night landing, an upload
   * confirming an earlier write): the views are still expired and read again, but a hold on a good copy
   * is not ended, since nothing the person did changed what the view lists (#4547).
   */
  invalidate(
    paths: string[],
    keep?: (spec: Pick<ResourceSpec<unknown>, 'path' | 'query'>) => boolean,
    { background = false }: { background?: boolean } = {},
  ) {
    if (!paths.length) {
      return;
    }
    paths = withRewardState(paths);
    this.invalidationListeners.forEach((listener) => listener(paths));
    const generation = this.generation;
    const at = this.now();
    this.invalidationWrites = this.invalidationWrites
      .then(async () => {
        // Read before the epoch moves, so a path with no record is not dated by this invalidation.
        const marks = this.marks ?? (await this.readMarks().catch(() => null));
        const next = (await this.readEpoch()) + 1;
        const marked = MARKED_PATHS.filter((path) => paths.some((prefix) => path.startsWith(prefix)));
        if (marks) for (const path of marked) marks[path] = { epoch: next, at };
        const written = this.storage.set('workout-resource-epoch.v1', String(next));
        if (marks && marked.length) {
          await Promise.all([written, this.storage.set(MARKS_KEY, JSON.stringify(marks))]);
        } else {
          await written;
        }
        if (generation === this.generation) {
          this.epoch = Promise.resolve(next);
        }
        if (!background) {
          const nextHold = (await this.readHoldEpoch()) + 1;
          await this.storage.set('workout-resource-hold-epoch.v1', String(nextHold));
          if (generation === this.generation) {
            this.holdEpoch = Promise.resolve(nextHold);
          }
        }
      })
      .catch(() => undefined);
    for (const entry of this.entries.values()) {
      if (paths.some((path) => entry.spec.path.startsWith(path)) && !keep?.(entry.spec)) {
        entry.revision++;
        if (!background) entry.holdRevision++;
        entry.policy.invalidate();
      }
    }
  }
  applyHistory(change: HistoryOperation) {
    const names = new Map<string, string[]>();
    for (const entry of this.entries.values()) {
      if (
        !entry.state.data ||
        (entry.spec.path !== '/api/day-log' &&
          !(change.domain === 'activity_logs' && entry.spec.path === '/api/activity-logs'))
      ) {
        continue;
      }
      if (change.domain === 'activity_logs') {
        const data = entry.state.data as { activityLogs?: { id: string }[] };
        this.publish(entry, {
          ...entry.state,
          data: entry.spec.schema.parse({
            ...data,
            activityLogs: (data.activityLogs ?? []).filter(
              (log) => log.id !== change.payload.id,
            ),
          }),
          saved: true,
        });
        continue;
      }
      const data = entry.state.data as {
        date: string;
        exercises: {
          exerciseLogId: string;
          workoutSessionId: string;
          setWeights: number[];
          reps: number[];
          sessionName: string;
        }[];
      };
      const exercises = overlayHistory(data.exercises, [change]);
      const updated = entry.spec.schema.parse({ ...data, exercises });
      this.publish(entry, { ...entry.state, data: updated, saved: true });
      names.set(data.date.replace(/\//g, '-'), [
        ...new Set(exercises.map((exercise) => exercise.sessionName)),
      ]);
    }
    for (const entry of this.entries.values()) {
      if (
        (entry.spec.path !== '/api/calendar-data' && entry.spec.path !== '/api/streak-data') ||
        !entry.state.data
      ) {
        continue;
      }
      const data = entry.state.data as {
        trainedDays: Record<string, string[]>;
        completedDays?: Record<string, string[]>;
        emptyOnlyDays?: Record<string, string[]>;
        emptyOnlyCompletedDays?: Record<string, string[]>;
      };
      const trainedDays = { ...data.trainedDays };
      const completedDays = data.completedDays && { ...data.completedDays };
      for (const [date, sessions] of names) {
        delete trainedDays[date];
        delete trainedDays[date.replace(/-/g, '/')];
        if (sessions.length) {
          trainedDays[date.replace(/-/g, '/')] = sessions;
        }
        // #4610: an edit can take a finished workout off a day, never finish one.
        const key = date.replace(/-/g, '/');
        const kept = completedDays?.[key]?.filter((name) => sessions.includes(name));
        if (completedDays && kept) {
          if (kept.length) completedDays[key] = kept;
          else delete completedDays[key];
        }
      }
      // #5150: a name that left a day leaves its empty-only list too, or a later read of the same name
      // would be taken for an empty workout's.
      const inStep = (only: Record<string, string[]> | undefined, days: Record<string, string[]> | undefined) =>
        only &&
        Object.fromEntries(
          Object.entries(only)
            .map(([date, list]) => [date, list.filter((name) => days?.[date]?.includes(name))] as const)
            .filter(([, list]) => list.length > 0),
        );
      this.publish(entry, {
        ...entry.state,
        data: entry.spec.schema.parse({
          ...data,
          trainedDays,
          completedDays,
          emptyOnlyDays: inStep(data.emptyOnlyDays, trainedDays),
          emptyOnlyCompletedDays: inStep(data.emptyOnlyCompletedDays, completedDays),
        }),
        saved: true,
      });
    }
  }
  // Only the views a mounted reader is watching. One that was expired while unmounted keeps its
  // saved data and loads when a reader next mounts (the refresh policy sees it expired).
  // `includeUnmounted` is for a person asking for the whole account to be read again (Restore).
  refreshVisible(manual = false, includeUnmounted = false) {
    return Promise.all(
      [...this.entries.entries()]
        .filter(
          ([key, entry]) =>
            !this.peekedOnly(entry) && (includeUnmounted || (this.readers.get(key) ?? 0) > 0),
        )
        .map(([, entry]) => this.load(entry.spec, manual)),
    );
  }
  /**
   * A pull on a screen (#4468): every view a reader is watching is read again, but only those
   * `force` picks skip the five-minute life. The rest are asked through their own policy, so a
   * history card or a view a saved workout already refreshed is not sent twice. Never sends more
   * than `refreshVisible(true)` does, and unwatched views stay as they are.
   */
  refreshScreen(force: (spec: Pick<ResourceSpec<unknown>, 'path' | 'query' | 'partition'>) => boolean) {
    return Promise.all(
      [...this.entries.entries()]
        .filter(([key, entry]) => !this.peekedOnly(entry) && (this.readers.get(key) ?? 0) > 0)
        .map(([, entry]) => this.load(entry.spec, force(entry.spec))),
    );
  }
  /**
   * #4276: a view that failed to refresh keeps its saved data and a "Could not update" notice. The
   * reconnect signal only sees a request that never reached the server, so a timeout leaves the
   * notice with nothing to re-read it. Called on a timer while the app is open: re-reads each view
   * showing that notice, through the view's own backoff, and a read that succeeds clears it.
   *
   * #4580: a view with no saved copy whose read failed is read again too, so a first open that was
   * refused does not stay empty until a screen remounts. It goes through the same `load`, so the same
   * backoff decides when; it needs a mounted reader (nothing is read for a view nobody is looking at),
   * and a refusal that cannot change (401, 403, 404, another rejected request, a schema failure) is not
   * read again.
   */
  retryFailed() {
    return Promise.all(
      [...this.entries.entries()]
        .filter(
          ([key, entry]) =>
            !this.peekedOnly(entry) &&
            !entry.denied &&
            (entry.state.data
              ? entry.state.error || entry.rereading
              : entry.readFailed && entry.readRetryable && (this.readers.get(key) ?? 0) > 0),
        )
        .map(([, entry]) => {
          if (entry.state.data) return this.load(entry.spec);
          entry.quietRetry = true;
          return this.load(entry.spec).finally(() => {
            entry.quietRetry = false;
          });
        }),
    );
  }
  // A form's draft is stored with the value the form was seeded with (#5088): `onSeed` gets it.
  async draft<T>(
    key: string,
    schema: ZodType<T>,
    onSeed?: (seed: unknown) => void,
  ): Promise<T | null> {
    const raw = await this.storage.get(`workout-draft.v1:${key}`);
    if (!raw) {
      return null;
    }
    const stored: unknown = JSON.parse(raw);
    if (stored && typeof stored === 'object' && '$draft' in stored) {
      const { $draft, $seed } = stored as { $draft: unknown; $seed?: unknown };
      onSeed?.($seed);
      return schema.parse($draft);
    }
    return schema.parse(stored);
  }
  saveDraft(key: string, value: unknown, seed?: unknown) {
    return this.storage.set(
      `workout-draft.v1:${key}`,
      JSON.stringify(seed === undefined ? value : { $draft: value, $seed: seed }),
    );
  }
  // Counts clears per key so a hook can tell that a save it is still holding was typed before the
  // draft was cleared, and drop it instead of bringing the draft back.
  private draftClears = new Map<string, number>();
  draftClearCount(key: string) {
    return this.draftClears.get(key) ?? 0;
  }
  clearDraft(key: string) {
    this.draftClears.set(key, this.draftClearCount(key) + 1);
    return this.storage.remove(`workout-draft.v1:${key}`);
  }
  write(
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body: unknown,
    invalidate: string[] = [],
    query?: Record<string, string>,
    // A write waits its turn behind earlier ones; a model call whose screen was closed while it
    // waited is not sent (#4463). Rejects with `WriteNotSent`, which a closed screen ignores.
    sendIf?: () => boolean,
  ) {
    const generation = this.generation;
    const result = this.writes.then(async () => {
      if (generation !== this.generation) {
        throw new Error('The account changed.');
      }
      if (sendIf && !sendIf()) {
        throw new WriteNotSent();
      }
      const operation =
        method === 'POST'
          ? this.connection.post
          : method === 'PUT'
            ? this.connection.put
            : method === 'PATCH'
              ? this.connection.patch
              : this.connection.delete;
      if (!operation) {
        throw new Error('This account connection does not support this action.');
      }
      let response: unknown;
      try {
        response =
          method === 'DELETE' && this.connection.delete
            ? await this.connection.delete(path, body, query)
            : method === 'POST'
              ? await this.connection.post(path, body, query)
              : method === 'PATCH' && query
                ? await this.connection.patch!(path, body, query)
                : await operation(path, body);
      } finally {
        // A shared read of what was just written (#4467) is out of date whether or not the answer
        // arrived: the server may have applied the write.
        for (const written of [path, ...invalidate]) dropSharedRead(this.connection, written);
      }
      if (generation !== this.generation) {
        throw new Error('The account changed.');
      }
      this.invalidate(invalidate);
      await this.invalidationWrites;
      if (generation !== this.generation) {
        throw new Error('The account changed.');
      }
      return response;
    });
    this.writes = result.catch(() => undefined);
    return result;
  }
  /**
   * A POST that only reads (#4943). It waits behind no write and delays none, and nothing is dropped or expired
   * for it. As with `write`, an answer that arrives after the account changed is not handed on.
   */
  async ask(path: string, body: unknown): Promise<unknown> {
    const generation = this.generation;
    const response = await this.connection.post(path, body);
    if (generation !== this.generation) {
      throw new Error('The account changed.');
    }
    return response;
  }
  media(source: string): Promise<string> {
    const existing = this.mediaRequests.get(source);
    if (existing) {
      return existing;
    }
    const request = this.readMedia(source).finally(() => this.mediaRequests.delete(source));
    this.mediaRequests.set(source, request);
    return request;
  }
  private async readMedia(source: string): Promise<string> {
    const generation = this.generation;
    const key = `exercise-media.v1:${source}`;
    let cached: string | null = null;
    try {
      cached = await this.storage.get(key);
    } catch (failure) {
      reportError(failure);
    }
    if (generation !== this.generation) {
      throw new Error('The account changed.');
    }
    if (cached && /^data:image\/(gif|png|jpeg|webp);base64,/.test(cached)) {
      return cached;
    }
    if (!this.connection.media) {
      throw new Error('Exercise media is unavailable.');
    }
    const data = await this.connection.media(source);
    if (generation !== this.generation) {
      throw new Error('The account changed.');
    }
    try {
      await this.storage.set(key, data);
    } catch (failure) {
      reportError(failure);
    }
    return data;
  }
  private cancelHooks = new Set<() => void>();
  /** Runs `hook` when this connection ends (sign-out or another account), for state held outside it. */
  onCancel(hook: () => void) {
    this.cancelHooks.add(hook);
  }
  /** Sends the saved views waiting to be written; the app calls it when it goes to the background. */
  flushWrites() {
    this.storage.flush();
  }
  cancel() {
    this.storage.flush();
    this.cancelHooks.forEach((hook) => hook());
    this.cancelHooks.clear();
    this.invalidationListeners.clear();
    this.generation++;
    this.entries.clear();
    this.readers.clear();
    this.claims.clear();
    this.peeks.clear();
    this.mediaRequests.clear();
    this.epoch = null;
    this.changes.cancel();
    this.listeners.forEach((listener) => listener());
  }
}
