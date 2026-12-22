import { wrapsConnection } from './connection-root.ts';
import { ApiError } from '../../features/account/api/client.ts';
import { connectivity, type Connectivity } from './Connectivity.ts';

/** The first wait after a queue's own push fails, when the answer names no time. */
export const PACER_FIRST_WAIT_MS = 30_000;
/** The longest wait, whether it doubled to it or the server asked for it. */
export const PACER_MAX_WAIT_MS = 5 * 60_000;
/** The shortest a rate-limit answer is believed: a server's "1" must not become a tight loop. */
export const PACER_MIN_RATE_WAIT_MS = 5000;
/** The wait after a 429 that names no time: the limiter's own window. */
export const PACER_RATE_WAIT_MS = 60_000;
/** A wake-up or a return to the app tries a queue only if its last attempt is at least this old. */
export const PACER_MIN_GAP_MS = 60_000;
/** The queues' own 60 s timers skip a queue that was tried this recently (a wake-up just ran it). */
const TICK_DEDUPE_MS = 5000;

/** The wait a 429 asks for: its `Retry-After` kept between 5 s and 5 min, or 60 s without one. */
export function rateWaitMs(retryAfterMs?: number) {
  return retryAfterMs === undefined || !Number.isFinite(retryAfterMs)
    ? PACER_RATE_WAIT_MS
    : Math.min(Math.max(retryAfterMs, PACER_MIN_RATE_WAIT_MS), PACER_MAX_WAIT_MS);
}

type Queue = {
  failures: number;
  holdUntil: number;
  lastAttempt: number;
  /** Skipped or held since it last ran, so the wake-up tries it. */
  held: boolean;
};
type Listener = { run: () => void; active: () => boolean };

/**
 * #4469. One pacer for the queues that upload through `/api/sync/push`, with two kinds of wait:
 *
 * - A **429** is the person's rate limit, so one hold covers every queue: the server's `Retry-After`
 *   (at least 5 s, at most 5 min), else 60 s. It advances no streak.
 * - A **5xx, a hung request or a proxy error page** is a doubling streak per queue, 30 s to 5 min.
 *   `Retry-After` may lengthen that wait, never shorten it. A queue's own accepted push resets its
 *   own streak only: another queue's success says nothing about this queue's payload.
 *
 * It holds back only what runs by itself. A person's own action (Sync now, pull to refresh, saving a
 * change) calls the store directly and is never held. A failure that arrives while a queue's wait is
 * running leaves it where it was (it only extends it if its `Retry-After` is later).
 *
 * A hold more than five minutes ahead of the clock counts as over (the clock was set back). Only the
 * wake-up below is a timer, and it exists only while a wait is running.
 */
export class UploadPacer {
  private queues = new Map<string, Queue>();
  private listeners = new Map<string, Listener>();
  private rateUntil = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private current: string | null = null;
  constructor(
    private now: () => number = () => Date.now(),
    network: Pick<Connectivity, 'subscribe'> = connectivity,
  ) {
    // Registered when the module loads, ahead of every screen's own listener, so a return is
    // cleared here before the queues are told to retry.
    network.subscribe(() => this.reset());
  }
  private queue(name: string) {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = { failures: 0, holdUntil: 0, lastAttempt: 0, held: false };
      this.queues.set(name, queue);
    }
    return queue;
  }
  private live(until: number) {
    const left = until - this.now();
    return left > 0 && left <= PACER_MAX_WAIT_MS;
  }
  /** Whether `queue` was tried less than `gap` ago. A clock set back makes it long ago, not just now. */
  private recent(queue: Queue, gap: number) {
    const since = this.now() - queue.lastAttempt;
    return since >= 0 && since < gap;
  }
  /** Whether an automatic attempt by `queue` should wait. */
  waiting(queue: string) {
    return this.live(this.rateUntil) || this.live(this.queue(queue).holdUntil);
  }
  /** How many waits in a row `queue`'s own failures have had. */
  streak(queue: string) {
    return this.queue(queue).failures;
  }
  lastAttempt(queue: string) {
    return this.queue(queue).lastAttempt;
  }
  /** `queue` sent (or is about to send) a push. */
  attempted(queue: string) {
    this.queue(queue).lastAttempt = this.now();
  }
  /** Runs `call` with `queue` as the one that is pushing; `pacedPush` reads it as the call starts. */
  as<T>(queue: string, call: () => T): T {
    const before = this.current;
    this.current = queue;
    try {
      return call();
    } finally {
      this.current = before;
    }
  }
  activeQueue() {
    return this.current;
  }
  /** The push route answered 429: one hold for every queue. */
  rateLimited(retryAfterMs?: number) {
    const now = this.now();
    const asked = rateWaitMs(retryAfterMs);
    if (!this.live(this.rateUntil) || now + asked > this.rateUntil) this.rateUntil = now + asked;
    for (const queue of this.queues.values()) queue.held = true;
    this.arm();
  }
  /** `queue`'s push failed, hung or got a proxy page. `retryAfterMs` may lengthen the wait. */
  failed(queue: string, retryAfterMs?: number) {
    const now = this.now();
    const state = this.queue(queue);
    const asked =
      retryAfterMs === undefined || !Number.isFinite(retryAfterMs)
        ? 0
        : Math.min(retryAfterMs, PACER_MAX_WAIT_MS);
    state.held = true;
    if (this.live(state.holdUntil)) {
      if (now + asked > state.holdUntil) state.holdUntil = now + asked;
    } else {
      state.failures++;
      const backoff = Math.min(PACER_FIRST_WAIT_MS * 2 ** (state.failures - 1), PACER_MAX_WAIT_MS);
      state.holdUntil = now + Math.max(asked, backoff);
    }
    this.arm();
  }
  /** `queue`'s push was accepted: its own streak ends, and the route plainly has room. */
  succeeded(queue: string) {
    const state = this.queue(queue);
    state.failures = 0;
    state.holdUntil = 0;
    this.rateUntil = 0;
    this.arm();
  }
  /** Back to no wait at all: a reconnect, a sign-in, an account switch, a sign-out. */
  reset() {
    this.queues.clear();
    this.rateUntil = 0;
    this.stopTimer();
  }
  /** `run` is tried when `queue`'s wait ends with nothing newer to say. */
  onDue(queue: string, run: () => void, active: () => boolean = () => true) {
    const entry = { run, active };
    this.listeners.set(queue, entry);
    return () => {
      if (this.listeners.get(queue) === entry) this.listeners.delete(queue);
    };
  }
  /** A tick of the queue's own 60 s timer. */
  tick(queue: string, run: () => void) {
    const state = this.queue(queue);
    if (this.waiting(queue)) {
      state.held = true;
      return;
    }
    if (this.recent(state, TICK_DEDUPE_MS)) return;
    state.lastAttempt = this.now();
    run();
  }
  /** A return to the app: one attempt if the last was a minute ago, whatever the wait. */
  resume(queue: string, run: () => void) {
    const state = this.queue(queue);
    if (this.recent(state, PACER_MIN_GAP_MS)) return;
    state.lastAttempt = this.now();
    run();
  }
  /**
   * An upload that something other than the queue's provider starts on its own. With no wait running
   * it runs as it always did; during a wait it keeps the return-to-the-app rule.
   */
  alongside<T>(queue: string, run: () => T): T | undefined {
    if (!this.waiting(queue)) return run();
    const state = this.queue(queue);
    if (this.recent(state, PACER_MIN_GAP_MS)) return undefined;
    state.lastAttempt = this.now();
    return run();
  }
  private arm() {
    this.stopTimer();
    const now = this.now();
    let next = Infinity;
    for (const [name, queue] of this.queues) {
      if (!queue.held || !this.listeners.has(name)) continue;
      for (const until of [queue.holdUntil, this.rateUntil])
        if (this.live(until) && until < next) next = until;
    }
    if (next === Infinity) return;
    this.timer = setTimeout(() => this.wake(next), Math.max(0, next - now));
    (this.timer as { unref?: () => void }).unref?.();
  }
  private wake(target: number) {
    this.timer = null;
    // Early (a timer that fires a hair before its time, or the clock moved): look again, never drop.
    if (this.now() < target) return this.arm();
    for (const [name, queue] of [...this.queues]) {
      const listener = this.listeners.get(name);
      if (!queue.held || !listener || this.waiting(name)) continue;
      queue.held = false;
      if (!listener.active() || this.recent(queue, PACER_MIN_GAP_MS)) continue;
      queue.lastAttempt = this.now();
      try {
        listener.run();
      } catch {
        // One queue's failure must not keep the others from trying.
      }
    }
    this.arm();
  }
  private stopTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

export const uploadPacer = new UploadPacer();

/**
 * What a queue's provider wires its 60 s timer, its return-to-the-app listener and its cleanup to.
 * `queue` names it; `active` says whether the app is in the foreground (the wake-up checks it as the
 * timers do). `remove` unhooks the queue from the wake-up (call it where the queue is cancelled).
 */
export function pacedSync(
  run: () => void,
  queue: string,
  active: () => boolean = () => true,
  pacer: UploadPacer = uploadPacer,
) {
  return {
    /** The queue's 60 s timer. */
    automatic: () => pacer.tick(queue, run),
    /** A return to the app or to the network. */
    resume: () => pacer.resume(queue, run),
    remove: pacer.onDue(queue, run, active),
  };
}

/**
 * `connection` for one queue's store: its pushes are attributed to `queue`, so a failure counts
 * against that queue's own streak. Every other member and call is the connection's own.
 */
export function queueConnection<C extends { post(...args: never[]): Promise<unknown> }>(
  connection: C,
  queue: string,
  pacer: UploadPacer = uploadPacer,
): C {
  if (typeof connection.post !== 'function') return connection;
  const wrapped = Object.create(connection) as C;
  wrapped.post = ((...args: unknown[]) =>
    pacer.as(queue, () =>
      Reflect.apply(connection.post, connection, args) as Promise<unknown>,
    )) as C['post'];
  // Home and Appearance share one preferences read per connection (#4467): the wrapper must find
  // the same shared answer as the bare connection, and a write through either must drop it for both.
  wrapsConnection(wrapped, connection);
  return wrapped;
}

/**
 * Whether an upload failure says the route is failing, rather than one change or the sign-in: a 429,
 * a 5xx, or a request that hung. A lost connection is not it: the client marks the phone offline,
 * `connectivity` probes for the return, and the return clears the pacer. A 401, another 4xx and an
 * account change say nothing about the route.
 */
function routeFailing(error: unknown) {
  if (error instanceof ApiError) return error.status === 429 || error.status >= 500;
  return error instanceof Error && error.name === 'TimeoutError';
}

/**
 * Feeds the pacer from one `/api/sync/push` call. A 200 that says the server could not write an
 * item (`retryable`) is neither a success nor a failure here; the queues read that themselves.
 * The queue is the one that started the call (`queueConnection`), read before the first await.
 */
export async function pacedPush<T>(
  call: () => Promise<T>,
  pacer: UploadPacer = uploadPacer,
  // False once the account changed while the call was out: its answer is nothing to pace on.
  current: () => boolean = () => true,
) {
  const queue = pacer.activeQueue() ?? 'other';
  pacer.attempted(queue);
  let answer: T;
  try {
    answer = await call();
  } catch (error) {
    if (current() && routeFailing(error)) {
      if (error instanceof ApiError && error.status === 429) pacer.rateLimited(error.retryAfterMs);
      else pacer.failed(queue, error instanceof ApiError ? error.retryAfterMs : undefined);
    }
    throw error;
  }
  const errors = (answer as { errors?: unknown } | null)?.errors;
  const held =
    Array.isArray(errors) &&
    errors.some((item) => (item as { retryable?: unknown } | null)?.retryable === true);
  if (!held && current()) pacer.succeeded(queue);
  return answer;
}
