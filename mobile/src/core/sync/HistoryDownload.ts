import { z } from 'zod';
import { CLOCK_MESSAGE, ClockError } from './clock.ts';
import type { ScopedStorage } from '../storage/LocalStorage.ts';
import { withDeadline } from './deadline.ts';
import { isLocalWriteFailure } from '../storage/write-failure.ts';
import { rateWaitMs } from './UploadPacer.ts';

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
// #5005: how many times in a row one key is waited for when the server answers 429.
export const HISTORY_RATE_WAITS = 5;
class RunLong extends Error {}
export type Failure = 'offline' | 'account' | 'busy' | 'unreadable' | 'slow' | 'long' | 'local';
// A write this phone's storage refused is the phone's own (#4565). An HTTP status or a reply that
// does not parse comes from the server; anything else thrown by a read (a fetch that never connected,
// a session that could not be renewed, a reply cut off part way) is the phone being offline.
export function classify(error: unknown): Failure {
  if (isLocalWriteFailure(error)) return 'local';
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
  // #5005: the app is in the background, and what ends a rate-limit wait early.
  private hidden = false;
  private endWait: (() => void) | null = null;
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
    this.hidden = false;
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
    this.endWait?.();
    this.publish({ status: 'paused', error: null });
    await this.save('paused');
  }
  // The account changed or was cleared: stop without touching its saved state.
  stop() {
    this.generation++;
    this.running = null;
    this.endWait?.();
  }
  // The app left the foreground: a wait for the rate limit ends here, and the run pauses as busy
  // until the return. A read already on its way is not cut off.
  background() {
    this.hidden = true;
    this.endWait?.();
  }
  private go() {
    const generation = ++this.generation;
    this.stoppedFor = null;
    this.hidden = false;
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
          const fetched = await this.fetch(domain, item, generation, startedAt);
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
        error:
          error instanceof ClockError
            ? CLOCK_MESSAGE
            : failureText[failure === 'unreadable' ? 'offline' : failure],
      });
      await this.save('failed').catch(() => undefined);
    }
  }
  // True once the key is saved, false when the server failed it on every attempt. Throws for a
  // failure that should stop the download: offline, signed out, busy, or a local save error.
  // A 429 is waited out on the same key (#5005). It is not one of the key's attempts.
  private async fetch(domain: HistoryDomain, key: string, generation: number, startedAt: number) {
    let waits = 0;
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
        const limited = error as { status?: unknown; retryAfterMs?: number } | null;
        if (limited?.status === 429 && generation === this.generation && waits < HISTORY_RATE_WAITS) {
          const ms = rateWaitMs(limited.retryAfterMs);
          // A wait that would outlast the run is not started.
          if (Date.now() - startedAt + ms <= HISTORY_RUN_MS && (await this.sitOut(ms, generation))) {
            waits++;
            attempt--;
            continue;
          }
        }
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
  /** Waits `ms`. False when the wait was ended: background, account change or cancel. */
  private async sitOut(ms: number, generation: number) {
    if (this.hidden) return false;
    const ended = new Promise<void>((resolve) => (this.endWait = resolve));
    await Promise.race([this.wait(ms), ended]);
    this.endWait = null;
    return !this.hidden && generation === this.generation;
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
