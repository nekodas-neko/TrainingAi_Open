// What the Oura Cloud feed reports to `error_events` (#2895 review, item 5), at most once an hour per
// kind and person in this process.
//
// The webhook signature, the subscription renewal and the connect backfill all fail without anyone
// watching: Oura retries, the timer fires again, the backfill runs in the background. Real Oura
// signing has never been exercised against this code, so a format mismatch would refuse every event
// and nothing would say so. Each report carries only the outcome (a verdict, a status, which headers
// were present) — never a token, a secret, a signature value or a request body.
//
// `@/lib/observability` is imported lazily: the renewal timer reaches this module from
// `instrumentation-node.ts`, and a static import would pull `@/lib/data` (and the Drizzle adapter's
// native addon) into the boot bundle — the reason `instrumentation-node.ts` avoids it itself.

// scrub-params imports nothing, so a static import cannot pull the Drizzle adapter into the boot bundle.
import { scrubErrorText } from '@/lib/observability/scrub-params'

export const OURA_REPORT_INTERVAL_MS = 60 * 60 * 1000

const lastReported = new Map<string, number>()
let observability: Promise<typeof import('@/lib/observability')> | null = null

/** For a kind that is expected and only worth seeing once a day (#3795: the daily reconcile's gaps). */
export const OURA_DAILY_REPORT_INTERVAL_MS = 24 * 60 * 60 * 1000

/**
 * Reports `message` under `kind`, unless the same kind was reported for the same person within
 * `context.intervalMs` (default an hour). Returns whether it was sent. `kind` and `context.userId`
 * are the throttle key (#5240: one account's fault must not hold back another's), so put the outcome
 * in the kind (`webhook-signature:mismatch`) and leave per-event detail in the message.
 */
export function reportOuraCloudIssue(
  kind: string, message: string, context: { userId?: string; intervalMs?: number } = {}, now = Date.now(),
): boolean {
  const key = context.userId ? `${kind}|${context.userId}` : kind
  const last = lastReported.get(key)
  if (last !== undefined && now - last < (context.intervalMs ?? OURA_REPORT_INTERVAL_MS)) return false
  lastReported.set(key, now)
  // #3673: scrubbed BEFORE the length cut, so a cut cannot leave half a quoted value behind.
  const err = new Error(`oura_cloud ${kind}: ${scrubErrorText(message)}`.slice(0, 500))
  // One import promise for every report, so concurrent reports never race the module load; a failed
  // load is forgotten so the next report tries again.
  observability ??= import('@/lib/observability')
  void observability
    .then(({ reportServerError }) => reportServerError(err, { userId: context.userId, url: `oura:${kind.split(':')[0]}` }))
    .catch(() => { observability = null })
  return true
}

/** Test seam: forget the throttle. */
export function resetOuraCloudReportThrottle(): void {
  lastReported.clear()
}
