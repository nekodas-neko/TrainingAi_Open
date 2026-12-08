/** How long a Health view may hold its first paint for the first card's read (#4348). */
export const FIRST_PAINT_LIMIT_MS = 1500;

/**
 * Whether a Health view draws its cards. The gate is for the first paint only: it waits for the
 * phone's own records and for the first card's read, so a cold open does not flash a dozen
 * placeholders for a few frames, and never longer than `FIRST_PAINT_LIMIT_MS`. After that every
 * card draws from its own read and holds its own place while it waits; one slow or idle read
 * can no longer keep the rest of the view away.
 */
export function healthViewOpens(input: {
  /** The first card's read has nothing yet and is still in flight. */
  firstWaiting: boolean;
  /** The phone's own health records have arrived, failed or do not apply. */
  recordsReady: boolean;
  limitReached: boolean;
}): boolean {
  return input.limitReached || (!input.firstWaiting && input.recordsReady);
}
