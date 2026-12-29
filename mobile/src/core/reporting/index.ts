import { CLOCK_MESSAGE, isClockFailure } from '../sync/clock.ts';
import { ErrorReporter, type ReportContext } from './ErrorReporter.ts';
import { failureReason, isNetworkFailure, looksRaw } from './scrub.ts';
import { clock, jsStartedAt } from './start-clock.ts';
import { StartupTimings } from './StartupTimings.ts';

/** The app's one reporter. It stays off in tests and dev builds; `installErrorReporting` enables it. */
export const errorReporter = new ErrorReporter();
/** The app's one start-up timing report (#3774); off like the reporter until installed. */
export const startupTimings = new StartupTimings(jsStartedAt, clock);

/** Record an unexpected error. Safe to call anywhere: it never throws and never waits. */
export function reportError(error: unknown, context?: ReportContext): void {
  errorReporter.report(error, context);
}

/** A notice that keeps a short reason, so a screenshot says what failed; also reports the error. */
export function failureNotice(notice: string, error: unknown, context?: ReportContext): string {
  reportError(error, context);
  if (isClockFailure(error)) return CLOCK_MESSAGE;
  return `${notice} (${failureReason(error)})`;
}

/**
 * What a store publishes as its error, for a screen to draw (#4565): our own sentence as it is, and
 * a connection failure or a raw transport message (host name, URL, Java class, stack) as `fallback`
 * plus a short reason, never the raw text. Only the second kind is reported.
 */
export function plainNotice(fallback: string, error: unknown, context?: ReportContext): string {
  if (isClockFailure(error)) return CLOCK_MESSAGE;
  if (error instanceof Error && error.message && !isNetworkFailure(error) && !looksRaw(error.message)) {
    return error.message;
  }
  return failureNotice(fallback, error, context);
}
