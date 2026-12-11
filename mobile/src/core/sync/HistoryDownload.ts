import { z } from 'zod';
import type { ScopedStorage } from '../storage/LocalStorage.ts';
import { withDeadline } from './deadline.ts';
import { isNetworkFailure } from '../reporting/scrub.ts';

// One kind of history, downloaded one key (a date, a month or a view name) at a time. `keys` is
// ordered newest first, so an interrupted download has already saved the most useful days.
// `fetch` saves that key's records to the phone and throws if it could not.
export type HistoryDomain = {
  id: string;
  label: string;
  unit: 'day' | 'month' | 'view';
  keys: string[];
  fetch(key: string): Promise<unknown>;
};
// Thrown by a domain whose source is briefly busy: the download stops and carries on later
// rather than skipping the key.
export class RetryLater extends Error {}
// One request (a day, a month, a view) that gets no answer, and a run that has gone on this long,
// each stop the download in a resumable state instead of leaving it "running" for good (#3906).
export const HISTORY_REQUEST_MS = 40_000;
export const HISTORY_RUN_MS = 10 * 60_000;
export class NoAnswer extends Error {}
class RunLong extends Error {}
export type Failure = 'offline' | 'account' | 'busy' | 'unreadable' | 'slow' | 'long' | 'local';
// An HTTP status or a reply that does not parse comes from the server; anything else thrown by a
// read (a fetch that never connected) is the phone being offline.
export function classify(error: unknown): Failure {
  if (error instanceof RetryLater) {
    return 'busy';
  }
  if (error instanceof NoAnswer) return 'slow';
  if (error instanceof RunLong) return 'long';
  const status =
    error && typeof error === 'object' && 'status' in error && typeof error.status === 'number'
      ? error.status
      : null;
  if (status === 401 || status === 403) {
    return 'account';
  }
  if (status === 408 || status === 429) {
    return 'busy';
  }
  if (status !== null || (error instanceof Error && /^(ZodError|SyntaxError)$/.test(error.name))) {
    return 'unreadable';
  }
  // #4565: an error that is not the network's (a full disk, a failed local write) is not "no
  // connection". Timeouts and aborts are network failures here, so they keep reading as offline.
  if (error instanceof Error && !isNetworkFailure(error)) return 'local';
  return 'offline';
}
const failureText: Record<Exclude<Failure, 'unreadable'>, string> = {
  slow: 'History download paused: a request got no answer. It carries on from where it stopped.',
  long: 'History download paused to rest. It carries on from where it stopped.',
  offline:
    'History download paused: no connection. It carries on from where it stopped once you are online.',
  account: 'History download paused: check your account, then tap Resume.',
  busy: 'History download paused: TrainingAi is busy. It carries on from where it stopped.',
  local: 'History download paused: could not save to this phone. Free some space, then tap Resume.',
};
// A key the server keeps failing to serve is skipped after this many reads, so one bad day cannot
// hold back every older one. Skipped keys are counted and shown when the download ends.
const ATTEMPTS = 3;
// #4483: the cursors are written every this many keys, and whenever the run stops for any reason, so
// a kill re-reads at most this many keys. A key is saved by its own read before its cursor moves, and
// reading it again overwrites the same keyed copy.
export const CURSOR_BATCH = 10;
// The anchor day is fixed when a download starts, so a resume after midnight walks the same keys.
export type HistoryPlan = { anchor: string; days: number };
export type HistoryDownloadStatus = 'idle' | 'running' | 'paused' | 'failed' | 'complete';
export type HistoryDownloadState = {
  ready: boolean;
  status: HistoryDownloadStatus;
  plan: HistoryPlan | null;
  domains: {
    id: string;
    label: string;
    unit: HistoryDomain['unit'];
    done: number;
    skipped: number;
    total: number;
  }[];
  done: number;
  total: number;
  skipped: number;
  error: string | null;
};
export const emptyHistoryDownload: HistoryDownloadState = {
  ready: false,
  status: 'idle',
  plan: null,
  domains: [],
  done: 0,
  total: 0,
  skipped: 0,
  error: null,
};
// `cursors[id]` is the last key of that domain saved to the phone. Every save is keyed, so
// re-reading a key after a kill overwrites it rather than adding a second copy.
const saved = z.object({
  version: z.literal(1),
  origin: z.string(),
  userId: z.string(),
  status: z.enum(['running', 'paused', 'failed', 'complete']),
  plan: z.object({ anchor: z.string(), days: z.number().int().positive() }),
  cursors: z.record(z.string(), z.string().nullable()),
  skipped: z.record(z.string(), z.array(z.string())).default({}),
});
const key = 'history-download.v1';

export class HistoryDownload {
  private current = emptyHistoryDownload;
  private listeners = new Set<() => void>();
  private generation = 0;
  private domains: HistoryDomain[] = [];
  private cursors: Record<string, string | null> = {};
  private skipped: Record<string, string[]> = {};
  private running: Promise<void> | null = null;
  // Why the last run stopped, in memory only: a phone-side failure is not retried on every foreground.
  private stoppedFor: Failure | null = null;
  private initializing: Promise<void> | null = null;
  constructor(
    private storage: ScopedStorage,
    private account: { origin: string; userId: string },
    private plan: (plan: HistoryPlan) => HistoryDomain[],
    private wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  ) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.current;
  private publish(patch: Partial<HistoryDownloadState>) {
    const next = { ...this.current, ...patch };
    const domains = this.domains.map((domain) => ({
      id: domain.id,
      label: domain.label,
      unit: domain.unit,
      done: this.position(domain),
      skipped: this.skipped[domain.id]?.length ?? 0,
      total: domain.keys.length,
    }));
    this.current = {
      ...next,
      domains,
      done: domains.reduce((sum, domain) => sum + domain.done, 0),
      total: domains.reduce((sum, domain) => sum + domain.total, 0),
      skipped: domains.reduce((sum, domain) => sum + domain.skipped, 0),
    };
    this.listeners.forEach((listener) => listener());
  }
  private position(domain: HistoryDomain) {
    const cursor = this.cursors[domain.id];
    return cursor == null ? 0 : domain.keys.indexOf(cursor) + 1;
  }
  initialize() {
    if (!this.initializing) {
      const generation = this.generation;
      this.initializing = (async () => {
        try {
          const raw = await this.storage.get(key);
          const data = raw ? saved.parse(JSON.parse(raw)) : null;
          if (
            data &&
            (data.origin !== this.account.origin || data.userId !== this.account.userId)
          ) {
            throw new Error('Wrong account.');
          }
          if (generation !== this.generation) {
            return;
          }
          this.domains = data ? this.plan(data.plan) : [];
          this.cursors = data?.cursors ?? {};
          this.skipped = data?.skipped ?? {};
          this.publish({
            ready: true,
            status: data?.status ?? 'idle',
            plan: data?.plan ?? null,
            error: null,
          });
        } catch {
          if (generation === this.generation) {
            this.initializing = null;
            this.publish({
              error: 'Could not open the saved history download.',
            });
          }
        }
      })();
    }
    return this.initializing;
  }
  // A download left running by a closed app, or stopped by a lost connection, carries on from its
  // cursors. One the user cancelled waits for them.
  async resumeIfInterrupted() {
    await this.initialize();
    if (
      !this.running &&
      this.stoppedFor !== 'local' &&
      (this.current.status === 'running' || this.current.status === 'failed')
    ) {
      await this.resume();
    }
  }
  async start(plan: HistoryPlan) {
    await this.initialize();
    if (!this.current.ready || this.running) {
      return;
    }
    this.domains = this.plan(plan);
    this.cursors = {};
    this.skipped = {};
    this.publish({ plan });
    await this.go();
  }
  async resume() {
    await this.initialize();
    if (!this.current.ready || this.running || !this.current.plan) {
      return;
    }
    await this.go();
  }
  async cancel() {
    if (!this.running) {
      return;
    }
    this.generation++;
    this.running = null;
    this.publish({ status: 'paused', error: null });
    await this.save('paused');
  }
  // The account changed or was cleared: stop without touching its saved state.
  stop() {
    this.generation++;
    this.running = null;
  }
  private go() {
    const generation = ++this.generation;
    this.stoppedFor = null;
    this.publish({ status: 'running', error: null });
    this.running = this.run(generation).finally(() => {
      if (generation === this.generation) {
        this.running = null;
      }
    });
    return this.running;
  }
  private async run(generation: number) {
    const startedAt = Date.now();
    let unwritten = 0;
    try {
      await this.save('running');
      for (const domain of this.domains) {
        for (let index = this.position(domain); index < domain.keys.length; index++) {
          if (generation !== this.generation) {
            return;
          }
          if (Date.now() - startedAt > HISTORY_RUN_MS) throw new RunLong();
          const item = domain.keys[index];
          const fetched = await this.fetch(domain, item, generation);
          if (generation !== this.generation) {
            return;
          }
          if (!fetched) {
            this.skipped = {
              ...this.skipped,
              [domain.id]: [...(this.skipped[domain.id] ?? []), item],
            };
          }
          this.cursors = { ...this.cursors, [domain.id]: item };
          if (++unwritten >= CURSOR_BATCH) {
            await this.save('running');
            unwritten = 0;
          }
          this.publish({});
        }
      }
      if (generation === this.generation) {
        await this.save('complete');
        this.publish({ status: 'complete' });
      }
    } catch (error) {
      if (generation !== this.generation) {
        return;
      }
      const failure = classify(error);
      this.stoppedFor = failure;
      this.publish({
        status: 'failed',
        error: failureText[failure === 'unreadable' ? 'offline' : failure],
      });
      await this.save('failed').catch(() => undefined);
    }
  }
  // True once the key is saved, false when the server failed it on every attempt. Throws for a
  // failure that should stop the download: offline, signed out, busy, or a local save error.
  private async fetch(domain: HistoryDomain, key: string, generation: number) {
    for (let attempt = 1; ; attempt++) {
      try {
        // The read itself is not stopped; the cursor stays on this key, and a late save of it only
        // overwrites the same keyed copy.
        await withDeadline(
          Promise.resolve().then(() => domain.fetch(key)),
          HISTORY_REQUEST_MS,
          'no answer',
        ).catch((error: unknown) => {
          throw error instanceof Error && error.message === 'no answer' && !(error instanceof RetryLater)
            ? new NoAnswer('no answer')
            : error;
        });
        return true;
      } catch (error) {
        if (classify(error) !== 'unreadable' || generation !== this.generation) {
          throw error;
        }
        if (attempt >= ATTEMPTS) {
          return false;
        }
        await this.wait(attempt * 2_000);
      }
    }
  }
  private save(status: Exclude<HistoryDownloadStatus, 'idle'>) {
    if (!this.current.plan) {
      return Promise.resolve();
    }
    return this.storage.set(
      key,
      JSON.stringify({
        version: 1,
        origin: this.account.origin,
        userId: this.account.userId,
        status,
        plan: this.current.plan,
        cursors: this.cursors,
        skipped: this.skipped,
      }),
    );
  }
}
