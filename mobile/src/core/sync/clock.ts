// #5263: whether this phone's clock is far from the server's, read from the `Date` header. A
// sign-in's expiry is judged on the phone's clock, so a date set wrong makes a good one look spent.

export const CLOCK_MESSAGE = "Check this phone's date and time, then retry.";

export class ClockError extends Error {
  constructor() {
    super(CLOCK_MESSAGE);
    this.name = 'ClockError';
  }
}

/**
 * #5303: whether a failure is the phone's date. Takes what a screen holds: the error, one that wraps
 * it (`cause`), the line a store already worded from it, or the errors of several reads.
 */
export function isClockFailure(failure: unknown): boolean {
  if (Array.isArray(failure)) return failure.some(isClockFailure);
  // Bounded, so a cause that points back at itself ends.
  for (let next = failure, depth = 0; next && depth < 5; depth++) {
    if (next === CLOCK_MESSAGE || next instanceof ClockError) return true;
    next = (next as { cause?: unknown }).cause;
  }
  return false;
}

/** The line a screen shows for a failed read or save: its own `line`, unless the date is why. */
export function failureLine<T>(failure: unknown, line: T): T | string {
  return isClockFailure(failure) ? CLOCK_MESSAGE : line;
}

/** The server's one-day access token. `lib/auth/__tests__` holds it to the server's constant. */
export const ACCESS_TOKEN_LIFE_SECONDS = 24 * 60 * 60;
/** Renew this long before the access token runs out (#2076). */
export const RENEW_BEFORE_SECONDS = 5 * 60;

/** How far this phone's clock may be ahead of the server's, and behind it, before it is wrong. */
export type ClockLimits = { ahead: number; behind: number };

/**
 * For something that already looks expired: a kept sign-in, or a failed one being worded. Drift, an
 * hour of daylight saving or a slow reply come nowhere near it.
 */
export const CLOCK_LIMIT_MS = 12 * 60 * 60_000;
export const EXPIRED_LIMITS: ClockLimits = { ahead: CLOCK_LIMIT_MS, behind: CLOCK_LIMIT_MS };

/**
 * For holding a renewal: only from where a new access token already counts as due, so every request
 * would renew. Short of that, and at any distance behind, renewing works, so it is left alone.
 */
export const RENEWAL_LIMITS: ClockLimits = {
  ahead: (ACCESS_TOKEN_LIFE_SECONDS - RENEW_BEFORE_SECONDS) * 1000,
  behind: Infinity,
};

const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * `sentAt` and `receivedAt` are this phone's clock around the request. The server's time has to be
 * outside that whole span by more than the limit, so a reply that took hours (the phone slept on it)
 * proves nothing. A missing or unreadable date, a reply a cache held (`Age`), or a clock that went
 * backwards while waiting proves nothing either.
 */
export function isClockFarOff(
  headers: Headers,
  sentAt: number,
  receivedAt: number,
  limits: ClockLimits = EXPIRED_LIMITS,
): boolean {
  const age = headers.get('age')?.trim();
  if (age && age !== '0') return false;
  const date = headers.get('date')?.trim();
  if (!date || !HTTP_DATE.test(date) || receivedAt < sentAt) return false;
  const server = Date.parse(date);
  return sentAt - server > limits.ahead || server - receivedAt > limits.behind;
}
