import { ApiError } from '../../features/account/api/client.ts';
import { connectivity, type Connectivity } from './Connectivity.ts';

/** The first wait after the upload route fails or refuses, when the answer names no time. */
export const PACER_FIRST_WAIT_MS = 30_000;
/** The longest wait, whether it doubled to it or the server asked for it. */
export const PACER_MAX_WAIT_MS = 5 * 60_000;
/** The shortest a server's `Retry-After` is taken at, so "0" cannot turn the wait into a tight loop. */
const PACER_MIN_WAIT_MS = 1000;

/**
 * #4469. One pacer for every queue that uploads through `/api/sync/push`. While that route refuses
 * (429), fails (5xx) or hangs, the queues' own timers and resumes wait for it instead of each asking
 * again every minute: the wait is the server's `Retry-After`, else 30 s doubling to five minutes. It
 * clears on the first answer that takes an upload, a reconnect, a sign-in, an account switch and a
 * sign-out. It holds back only what runs by itself; a person's own action (Sync now, pull to
 * refresh, saving a change) calls the store directly and is never held. A failure that arrives
 * while a wait is running (another store's attempt that was already out, or a person's own) leaves
 * the wait where it was, so nine stores failing together count once and a tap does not restart it.
 *
 * Only the wake-up below is a timer, and it exists only while a wait is running.
 */
export class UploadPacer {
  private failures = 0;
  private holdUntil = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  constructor(
    private now: () => number = () => Date.now(),
    network: Pick<Connectivity, 'subscribe'> = connectivity,
  ) {
    // Registered when the module loads, ahead of every screen's own listener, so a return is
    // cleared here before the queues are told to retry.
    network.subscribe(() => this.reset());
  }
  /** Whether an automatic attempt should wait. */
  waiting() {
    return this.now() < this.holdUntil;
  }
  /** How many waits in a row this run of failures has had. */
  get streak() {
    return this.failures;
  }
  /** The upload route refused, failed or hung. `retryAfterMs` is the server's own word on when. */
  failed(retryAfterMs?: number) {
    const now = this.now();
    const asked =
      retryAfterMs === undefined || !Number.isFinite(retryAfterMs)
        ? null
        : Math.min(Math.max(retryAfterMs, PACER_MIN_WAIT_MS), PACER_MAX_WAIT_MS);
    if (now < this.holdUntil) {
      if (asked !== null && now + asked > this.holdUntil) this.hold(now + asked);
      return;
    }
    this.failures++;
    this.hold(
      now + (asked ?? Math.min(PACER_FIRST_WAIT_MS * 2 ** (this.failures - 1), PACER_MAX_WAIT_MS)),
    );
  }
  /** The route took an upload. */
  succeeded() {
    this.reset();
  }
  /** Back to no wait: a success, a reconnect, a sign-in, an account switch, a sign-out. */
  reset() {
    this.failures = 0;
    this.holdUntil = 0;
    this.stopTimer();
  }
  /** `listener` runs when a wait ends with the route still unanswered, so the queues try together. */
  onDue(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private hold(until: number) {
    this.holdUntil = until;
    this.stopTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.waiting()) return;
      for (const listener of [...this.listeners]) {
        try {
          listener();
        } catch {
          // One queue's failure must not keep the others from trying.
        }
      }
    }, until - this.now());
    (this.timer as { unref?: () => void }).unref?.();
  }
  private stopTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

export const uploadPacer = new UploadPacer();

/**
 * What a queue's own timer and resume call instead of `sync` directly: skipped while the pacer
 * waits, and `remove` unhooks the queue from the wake-up (call it where the queue is cancelled).
 */
export function pacedSync(run: () => void, pacer: UploadPacer = uploadPacer) {
  return {
    automatic() {
      if (!pacer.waiting()) run();
    },
    remove: pacer.onDue(run),
  };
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
 */
export async function pacedPush<T>(
  call: () => Promise<T>,
  pacer: UploadPacer = uploadPacer,
  // False once the account changed while the call was out: its answer is nothing to pace on.
  current: () => boolean = () => true,
) {
  let answer: T;
  try {
    answer = await call();
  } catch (error) {
    if (current() && routeFailing(error)) pacer.failed(error instanceof ApiError ? error.retryAfterMs : undefined);
    throw error;
  }
  const errors = (answer as { errors?: unknown } | null)?.errors;
  const held =
    Array.isArray(errors) &&
    errors.some((item) => (item as { retryable?: unknown } | null)?.retryable === true);
  if (!held && current()) pacer.succeeded();
  return answer;
}
