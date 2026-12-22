// One report per person, local day and read name for a read a route answered with its empty value (#4579).
//
// `lostReads().settle` used to catch, name and discard the error, so a read that failed every time for one
// account answered 200, marked, and left nothing in `error_events`. The route now tells `lostReads` who it
// is answering and the one report goes through `reportServerError` (the same table `reportWithheldOnce` writes).
// In memory and bounded; a restart can report a day once more. A report never throws and never leaves an
// unhandled rejection: `reportServerError` swallows its own insert failure, and a throw before it is caught here.
//
// What goes in: the read's name, the route, and the error's own class and message after the scrubber that
// every stored error text goes through (`safeErrorText`). A Drizzle `Failed query: <sql>` message carries the
// statement, so for that shape the cause's own text is used and the statement is dropped. No stack of the
// original error, no bound parameter, no health value.
import { safeErrorText } from '@/lib/observability/scrub-params'
import { DEFAULT_TZ, todayInTz } from '@trainingai/shared/date-utils'

const reported = new Set<string>()
export const LOST_READ_REPORT_CAP = 2000

export interface LostReadContext {
  userId: string
  /** The route's own name for the report's `url`, e.g. `cardio-week`. */
  route: string
  /** The person's timezone: the report is once per local day. */
  tz?: string | null
}

/** The error's own class and message, scrubbed, never the statement a query error carries. */
export function describeLostRead(err: unknown): string {
  if (!(err instanceof Error)) return 'non-error value thrown'
  const source = /^Failed query\b/.test(err.message) && err.cause instanceof Error ? err.cause : err
  const text = /^Failed query\b/.test(source.message) ? 'Failed query' : safeErrorText(source)
  return `${source.constructor?.name || 'Error'}: ${text}`.slice(0, 300)
}

export type LostReadSink = (err: Error, context: { userId: string; url: string }) => void

/** `sink` stores the report; it is passed in so this module reaches no database code (the data layer's own code uses it). */
export function reportLostReadOnce(ctx: LostReadContext, name: string, err: unknown, sink: LostReadSink): void {
  try {
    const key = `${ctx.userId}:${todayInTz(ctx.tz ?? DEFAULT_TZ)}:${name}`
    if (reported.has(key)) return
    if (reported.size >= LOST_READ_REPORT_CAP) reported.clear()
    reported.add(key)
    sink(
      new Error(`read lost: ${name} (${describeLostRead(err)})`),
      { userId: ctx.userId, url: `${ctx.route}:lost-read` },
    )
  } catch { /* a report must never break the request */ }
}

/** Test hooks. */
export function resetLostReadReports(): void { reported.clear() }
export function lostReadReportCount(): number { return reported.size }
