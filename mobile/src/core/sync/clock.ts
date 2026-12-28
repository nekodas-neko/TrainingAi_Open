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
 * Half the one-day access token: a fresh sign-in only looks expired a day or more ahead, and drift,
 * an hour of daylight saving or a slow reply come nowhere near it.
 */
export const CLOCK_LIMIT_MS = 12 * 60 * 60_000;

const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * `sentAt` and `receivedAt` are this phone's clock around the request. The server's time has to be
 * outside that whole span by more than the limit, so a reply that took hours (the phone slept on it)
 * proves nothing. A missing or unreadable date, a reply a cache held (`Age`), or a clock that went
 * backwards while waiting proves nothing either.
 */
export function isClockFarOff(headers: Headers, sentAt: number, receivedAt: number): boolean {
  const age = headers.get('age')?.trim();
  if (age && age !== '0') return false;
  const date = headers.get('date')?.trim();
  if (!date || !HTTP_DATE.test(date) || receivedAt < sentAt) return false;
  const server = Date.parse(date);
  return sentAt - server > CLOCK_LIMIT_MS || server - receivedAt > CLOCK_LIMIT_MS;
}
