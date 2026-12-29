// The daily reconciliation read (#3079): re-reads the last `RECONCILE_DAYS` days of every document
// type and the heart-rate series for each connected user, through the same code as the connect
// backfill (`backfillOuraCloud`). Once a week, on the user's local `RECONCILE_WEEKLY_WEEKDAY`, the
// same pass reaches back `RECONCILE_WEEKLY_DAYS` instead (#3795 item 4), for an older night Oura
// revised whose event was lost through all of Oura's retries.
//
// The weekly reach is a choice of window inside the daily pass, not a second timer: the clock below
// restarts with every deploy (up to daily while the native app lands), so a 7-day timer could go a
// month without firing, and a second lock and a second schedule are two more things to keep right.
// The cost is that a weekday with no pass (the server down all day) skips that week's long read.
//
// What a pass did not store is reported (#3795 item 2): documents that failed the spec, types Oura
// refused with a 403, and types refused although the grant covers them, each at most once a day.
// A type on `EXPECTED_REFUSED_DESPITE_GRANT` is kept apart, so it neither makes noise nor hides a new
// type being refused; `daily_resilience` was the one (#3212) until it was mapped to `stress` (#3873).
// The ring's battery is read too (#3875), so a day with no webhook event still records a level.
//
// Webhooks are the primary feed, but Oura retries a failed delivery only about ten times over an
// hour, so a missed event used to be recovered only by a manual backfill. Oura also revises a night
// after it first arrives, and heart rate lands in batches. This catches all three, and a workout or
// session deleted in the Oura app whose delete event was missed: one gone from a day it re-read is
// tombstoned (#3087, #3153). A tag or rest period too (#3898), though never on an empty answer. Every upsert is
// idempotent, so a day that did not change writes the same rows and re-scores nothing
// (`rescore-nights.ts` acts only on a night whose fingerprint changed).
//
// Scheduled like the webhook renewal (`renewal.ts`): in-process, production only, under a
// session-level advisory lock so two replicas never run a pass at once. The first pass waits
// `FIRST_PASS_DELAY_MS` after boot, then one every `RECONCILE_INTERVAL_MS`. A release restarts the
// clock, so the read also runs shortly after every deploy.
import type { Pool } from 'pg'
import { isRingBatteryBackedOff } from './ring-battery-backoff'
import { getPool } from '@/lib/data/postgres/client'
import type { WorkoutRepository } from '@/lib/data/repository'
import { DEFAULT_TZ, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils'
import { backfillOuraCloud, listRefusedTypes, type OuraBackfillReport, type OuraBackfillResult } from './backfill'
import { stillRhrRefresher } from './still-rhr'
import { ouraOAuthConfig, type OuraOAuthConfig } from './config'
import { OURA_DAILY_REPORT_INTERVAL_MS, reportOuraCloudIssue } from './report'
import { withSessionLock } from './renewal'
import { logError } from '@/lib/observability/log-error'

/** Today and the two days before it: last night, and the nights Oura is still likely to revise. */
export const RECONCILE_DAYS = 3
/** The weekly pass's reach: two weeks, well past the heart-rate catch-up's 7-day lookback. */
export const RECONCILE_WEEKLY_DAYS = 14
/** The user's local weekday (0 Sunday … 6 Saturday) whose pass reaches back `RECONCILE_WEEKLY_DAYS`: clear of Tuesday's release. */
export const RECONCILE_WEEKLY_WEEKDAY = 3
/**
 * Types Oura refuses although the grant covers them by our scope map, known and accepted. Empty since
 * #3873: resilience was here (#3212) while it was mapped to `heart_health`, a scope Oura does not
 * serve it under. Mapped to `stress` now, a grant without that scope skips it as not shared, and a
 * refusal under a grant that has it is a real problem, reported as one.
 */
export const EXPECTED_REFUSED_DESPITE_GRANT: ReadonlySet<string> = new Set<string>()
export const RECONCILE_INTERVAL_MS = 24 * 60 * 60 * 1000
/** Clear of the renewal's first pass (5 min) and of a deploy's first minutes of traffic. */
export const FIRST_PASS_DELAY_MS = 20 * 60 * 1000
const LOCK_KEY = 'oura-daily-reconcile'

export interface ReconcileUserOutcome {
  userId: string
  from: string
  to: string
  result: 'ok' | 'stopped_early' | 'not_connected' | 'reauth' | 'invalid_range' | 'error'
}

export interface ReconcileDeps {
  repo: WorkoutRepository
  config: OuraOAuthConfig
  /** Replaceable for tests. */
  backfill?: typeof backfillOuraCloud
  now?: () => Date
}

/** How many days the pass for a user whose local day is `day` (`YYYY-MM-DD`) re-reads. */
export function reconcileDaysFor(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay() === RECONCILE_WEEKLY_WEEKDAY ? RECONCILE_WEEKLY_DAYS : RECONCILE_DAYS
}

/** What the pass read but did not store, reported at most once a day per kind. Counts and type names only. */
export function reportReconcileGaps(userId: string, from: string, to: string, report: OuraBackfillReport): void {
  const daily = { userId, intervalMs: OURA_DAILY_REPORT_INTERVAL_MS }
  if (report.dropped > 0) {
    reportOuraCloudIssue('reconcile:dropped', `${report.dropped} documents or rows over ${from}..${to} did not match the spec and were not stored`, daily)
  }
  if (report.forbidden.length > 0) {
    reportOuraCloudIssue('reconcile:forbidden', `Oura refused ${listRefusedTypes(report.forbidden, report.refusalReasons)} over ${from}..${to}`, daily)
  }
  if (report.failed.length > 0) {
    reportOuraCloudIssue('reconcile:entries-failed', `not stored over ${from}..${to}: ${report.failed.join(', ')}`, daily)
  }
  const unexpected = report.refusedDespiteGrant.filter(t => !EXPECTED_REFUSED_DESPITE_GRANT.has(t))
  const expected = report.refusedDespiteGrant.filter(t => EXPECTED_REFUSED_DESPITE_GRANT.has(t))
  if (unexpected.length > 0) {
    reportOuraCloudIssue('reconcile:refused-despite-grant', `Oura refused ${listRefusedTypes(unexpected, report.refusalReasons)} although the grant covers it`, daily)
  }
  if (expected.length > 0) {
    reportOuraCloudIssue('reconcile:refused-despite-grant-expected', `Oura refused ${listRefusedTypes(expected, report.refusalReasons)} although the grant covers it (expected, #3212)`, daily)
  }
}

function outcomeOf(result: OuraBackfillResult): ReconcileUserOutcome['result'] {
  if (!result.ok) return result.error
  return result.report.stoppedEarly ? 'stopped_early' : 'ok'
}

/**
 * One user's read over the last `daysFor(today)` local days, with its gaps and failures reported
 * (throttled). Never throws.
 */
export async function reconcileOuraUser(
  deps: ReconcileDeps, userId: string, daysFor: (day: string) => number,
): Promise<ReconcileUserOutcome> {
  const backfill = deps.backfill ?? backfillOuraCloud
  const now = deps.now?.() ?? new Date()
  const user = await deps.repo.getUserById(userId).catch(() => null)
  const tz = user?.timezone ?? DEFAULT_TZ
  let from = ''
  let to = ''
  try {
    // Inside the try: a stored time zone that is not one throws here.
    to = toAestDay(now, tz)
    from = shiftDateStr(to, -(daysFor(to) - 1))
    // Loaded here, as `runOuraReconcile` loads `@/lib/data`: this module is reached from the boot timer.
    const { workoutHrReattributor } = await import('@/lib/workout/post-completion-hr')
    const { rescoreWithTodayReadiness } = await import('@/lib/health/today-readiness-scorer')
    const result = await backfill({ repo: deps.repo, config: deps.config, rescore: rescoreWithTodayReadiness(deps.repo), workoutHr: workoutHrReattributor(deps.repo), stillRhr: stillRhrRefresher(deps.repo) }, userId, {
      // #3875: the battery too, so a quiet day with no sleep, activity or workout event still
      // records a level. Its own 401 or 403 is a per-type refusal and never stops the pass.
      from, to, dryRun: false, heartRate: true, ringBattery: !isRingBatteryBackedOff(userId, now.getTime()), tz, tombstoneAbsent: true, stampData: false,
    })
    // #3925: the daily backstop for a day the app is never opened on.
    const { settleBodyBatteryDaysSoon } = await import('@/lib/health/body-battery-settle')
    settleBodyBatteryDaysSoon(deps.repo, userId, tz)
    const outcome = outcomeOf(result)
    if (result.ok) reportReconcileGaps(userId, from, to, result.report)
    if (outcome !== 'ok') {
      const detail = result.ok ? result.report.stoppedEarly ?? outcome : outcome
      console.warn(`[oura] daily reconciliation ${from}..${to}: ${detail}`)
      reportOuraCloudIssue(`reconcile:${outcome}`, detail, { userId })
    }
    return { userId, from, to, result: outcome }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown'
    logError('[oura] daily reconciliation failed:', message)
    reportOuraCloudIssue('reconcile:error', message, { userId })
    return { userId, from, to, result: 'error' }
  }
}

/**
 * One pass over every connected user, one at a time: each user is under twenty Oura requests and a
 * few hundred upserts, and the pool is deliberately small. One user's failure never stops the next.
 */
export async function reconcileOuraCloud(deps: ReconcileDeps): Promise<ReconcileUserOutcome[]> {
  const now = deps.now?.() ?? new Date()
  const out: ReconcileUserOutcome[] = []
  for (const userId of await deps.repo.listOuraCloudConnectedUserIds()) {
    out.push(await reconcileOuraUser({ ...deps, now: () => now }, userId, reconcileDaysFor))
  }
  return out
}

/** One pass under the lock. `null` when another replica holds it or Oura is not configured. */
export async function runOuraReconcile(
  deps?: { pool: Pick<Pool, 'connect'>; reconcile: ReconcileDeps },
): Promise<ReconcileUserOutcome[] | null> {
  let resolved = deps
  if (!resolved) {
    const config = ouraOAuthConfig()
    if (!config) return null
    const { getRepositoryAsync } = await import('@/lib/data')
    resolved = { pool: getPool(), reconcile: { repo: await getRepositoryAsync(), config } }
  }
  const { reconcile } = resolved
  return withSessionLock(resolved.pool, LOCK_KEY, () => reconcileOuraCloud(reconcile), 'daily reconciliation')
}

/** One timer tick. Never throws: the next tick tries again either way. */
export function reconcilePass(run: () => Promise<ReconcileUserOutcome[] | null> = () => runOuraReconcile()): Promise<void> {
  return run()
    .then(outcomes => {
      if (outcomes) console.info(`[oura] daily reconciliation: ${outcomes.filter(o => o.result === 'ok').length} of ${outcomes.length} user(s) read`)
    })
    .catch(err => {
      const message = err instanceof Error ? err.message : 'unknown'
      logError('[oura] daily reconciliation pass failed:', message)
      reportOuraCloudIssue('reconcile:error', message)
    })
}

let timer: ReturnType<typeof setTimeout> | null = null

/** Starts the daily reconciliation in this process. Production only, with Oura configured; idempotent. */
export function startOuraReconcile(env: NodeJS.ProcessEnv = process.env): boolean {
  if (timer || env.NODE_ENV !== 'production' || !ouraOAuthConfig(env)) return false
  const pass = () => { void reconcilePass() }
  timer = setTimeout(() => {
    pass()
    setInterval(pass, RECONCILE_INTERVAL_MS).unref?.()
  }, FIRST_PASS_DELAY_MS)
  timer.unref?.()
  return true
}
