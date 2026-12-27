import { HR_RETENTION_DAYS, RR_RETENTION_DAYS } from '@trainingai/shared/devices/hr-sample-limits'
import { dropSparseHrHours, DENSITY_GATED_HR_SOURCES } from '@trainingai/shared/health/intraday-hr-contributors'
import { workoutHrSpanVerdict, type WorkoutHrSpan } from '@trainingai/shared/workout/workout-hr-density'
import { eq, and, or, gte, lte, lt, asc, desc, isNotNull, isNull, inArray, sql, getTableColumns, type SQL, type SQLWrapper } from 'drizzle-orm'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { getDb } from '../client'
import { getPool } from '../client'
import * as s from '../schema'
import { scrubErrorText, scrubErrorStack, scrubStringsDeep } from '@/lib/observability/scrub-params'
import { overnightHrvFromSeries, overnightRecoveryIndexHoursFromSeries, sleepShapeFromHypnogram, type OuraSleepShape } from '@trainingai/shared/health/oura-sleep-detail'
import type { OuraCloudHeartrateWrite, OuraDailyRow, OuraSleepUpsertRow, OuraDailySummaryRow, OuraDailyDerivedRow, OuraDailyDerivedPatch, WorkoutHrStatsInput, WorkoutHrStatsRow, SetHrStatsRow, DaytimeHrvModelRow } from '../../repository'
import type { SetHrRow, RichSetMarker } from '@trainingai/shared/workout/set-hr-stats'
import { WORKOUT_HR_PAD_MS } from '@trainingai/shared/workout/hr-summary'
import { aestMidnight, todayInTz, DEFAULT_TZ, shiftDateStr } from '@trainingai/shared/date-utils'
import { shouldPrune } from '../retention-throttle'
import { errorLog } from '@trainingai/shared/logger'
import { trackPendingWrite } from '@/lib/observability/pending-writes'
import { pickMainSleepRows, mainWindowOf } from '../sleep-session-rows'
import { collapseOnConflict, keepLatestNonNull } from '../collapse-conflicts'
import { bodyCompSnapshot } from '@trainingai/shared/health/body-composition'
import { correctBodyFatPct, type BodyFatCalibration } from '@trainingai/shared/health/body-fat-calibration'
import { mergeSet, initialSourceMap, type HealthSource, type SourceColumn } from '@/lib/data/health-source'
import { nightSourceRank, beforeSourceSwitch } from '@trainingai/shared/health/source-rank'
import { isNightWindow } from '@trainingai/shared/health/sleep-night'
import { getOuraCloudSwitchDay } from './oura-cloud-tokens'
import { createUserReadMemo, userReadMemosEnabled } from '../user-read-memo'
import { dropSessionHrr } from '../session-hrr-memo'
import { resolveDsToMs, LAG_PERCENTILE, type ClockAnchor, type ClockOffsets } from '@/lib/oura-ble/clock'
import { CORROBORATION, MIN_RELIABLE_SAMPLES, PLAUSIBLE_MIN_BPM, PLAUSIBLE_MAX_BPM, observedHrFromCounts, type ObservedHrProfile } from '@trainingai/shared/health/observed-hr'
import { redecodeJobKind, canFollowRunningRedecode } from '@/lib/oura-ble/redecode-job-kind'

// Per-field provenance columns (migration 120) for the two multi-source Oura tables.
const OURA_DAILY_SOURCE_COLS: SourceColumn[] = [
  { prop: 'readinessScore', col: 'readiness_score' }, { prop: 'temperatureDeviation', col: 'temperature_deviation' },
  { prop: 'temperatureTrendDeviation', col: 'temperature_trend_deviation' }, { prop: 'readinessContributors', col: 'readiness_contributors' },
  { prop: 'sleepScore', col: 'sleep_score' }, { prop: 'sleepContributors', col: 'sleep_contributors' },
  { prop: 'activityScore', col: 'activity_score' }, { prop: 'activeCalories', col: 'active_calories' },
  { prop: 'totalCalories', col: 'total_calories' }, { prop: 'equivalentWalkingDistance', col: 'equivalent_walking_distance' },
  { prop: 'highActivityTimeSec', col: 'high_activity_time_sec' }, { prop: 'mediumActivityTimeSec', col: 'medium_activity_time_sec' },
  { prop: 'lowActivityTimeSec', col: 'low_activity_time_sec' }, { prop: 'sedentaryTimeSec', col: 'sedentary_time_sec' },
  { prop: 'nonWearTimeSec', col: 'non_wear_time_sec' }, { prop: 'activityContributors', col: 'activity_contributors' },
  { prop: 'restingTimeSec', col: 'resting_time_sec' }, { prop: 'avgMetMinutes', col: 'avg_met_minutes' },
  { prop: 'highActivityMetMinutes', col: 'high_activity_met_minutes' }, { prop: 'mediumActivityMetMinutes', col: 'medium_activity_met_minutes' },
  { prop: 'lowActivityMetMinutes', col: 'low_activity_met_minutes' }, { prop: 'stressHigh', col: 'stress_high' },
  { prop: 'recoveryHigh', col: 'recovery_high' }, { prop: 'daySummary', col: 'day_summary' },
  { prop: 'vo2Max', col: 'vo2_max' }, { prop: 'vascularAge', col: 'vascular_age' },
  { prop: 'pulseWaveVelocity', col: 'pulse_wave_velocity' }, { prop: 'resilienceLevel', col: 'resilience_level' },
  { prop: 'resilienceContributors', col: 'resilience_contributors' }, { prop: 'recommendedBedtimeStart', col: 'recommended_bedtime_start' },
  { prop: 'recommendedBedtimeEnd', col: 'recommended_bedtime_end' }, { prop: 'sleepTimeStatus', col: 'sleep_time_status' },
  { prop: 'sleepTimeRecommendation', col: 'sleep_time_recommendation' }, { prop: 'breathingDisturbanceIndex', col: 'breathing_disturbance_index' },
]
const OURA_SLEEP_SOURCE_COLS: SourceColumn[] = [
  { prop: 'ouraId', col: 'oura_id' }, { prop: 'durationHours', col: 'duration_hours' },
  { prop: 'deepSleepHours', col: 'deep_sleep_hours' }, { prop: 'remSleepHours', col: 'rem_sleep_hours' },
  { prop: 'lightSleepHours', col: 'light_sleep_hours' }, { prop: 'awakHours', col: 'awake_hours' },
  { prop: 'efficiency', col: 'efficiency' }, { prop: 'onsetLatencySec', col: 'onset_latency_sec' },
  { prop: 'averageHrvMs', col: 'average_hrv_ms' }, { prop: 'avgHeartRate', col: 'avg_heart_rate' },
  { prop: 'lowestHeartRate', col: 'lowest_heart_rate' }, { prop: 'restlessPeriods', col: 'restless_periods' },
  { prop: 'sleepScore', col: 'sleep_score' }, { prop: 'respiratoryRate', col: 'respiratory_rate' },
  { prop: 'sleepPhase5Min', col: 'sleep_phase_5_min' }, { prop: 'timeInBedHours', col: 'time_in_bed_hours' },
]
import { mergeHrSources, isAggregatorHrSource, AGGREGATOR_HR_SOURCES, AGGREGATOR_COVER_MS } from '@trainingai/shared/health/hr-window-merge'
import {
  closedObservedCounts, dropObservedHrDay, observedHrDayCacheEnabled,
  observedHrQueryCounts, splitObservedWindow, STRAP_BUCKET_MS,
} from '../observed-hr-day-cache'
import { computeHrZones } from '@trainingai/shared/health/hr-zones'
import { accumulateZoneSeconds, type HrReading } from '@trainingai/shared/health/zone-minutes'
import { activityHrWindows } from '@trainingai/shared/health/activity-hr-windows'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { logError } from '@/lib/observability/log-error'
import { lockAccountRow, lockAccountRowForReplace, withBoundedLockWait } from '@/lib/coach/lock-wait'

type Db = ReturnType<typeof getDb>

/**
 * BF-222. A retention prune that fails must leave a row where the session-start read looks.
 *
 * These prunes are fire-and-forget on the write path and used to end in `console.error`, i.e.
 * stdout, which nothing reads. Neither had ever run when this was written (both tables were still
 * inside their horizon), so their first execution, ~2026-10-15 for `rr_intervals` and ~2026-12-19
 * for `oura_heartrate`, would have failed invisibly and the table would simply have kept growing.
 * Written directly with the same handle rather than through `reportServerError`, which reaches the
 * database via `@/lib/data` and would make this slice import its own composition root.
 */
export function recordPruneFailure(db: Db, table: string, err: unknown): void {
  logError(`[prune] ${table} failed:`, err)
  const message = `[prune] ${table} retention DELETE failed: ${scrubErrorText(err instanceof Error ? err.message : String(err))}`
  trackPendingWrite(db.insert(s.errorEvents).values({
    userId: null, source: 'server', message: message.slice(0, 2000),
    stack: err instanceof Error && err.stack ? scrubErrorStack(err.stack).slice(0, 8000) : null,
    url: `prune:${table}`, userAgent: null,
  }).catch(e => logError('[prune] could not record the failure either:', e)))
}

// ── Daily Scores ───────────────────────────────────────────────────────────────

export async function upsertOuraDaily(db: Db, userId: string, rows: OuraDailyRow[], source: HealthSource): Promise<void> {
  if (rows.length === 0) return
  // #2985: the Oura writers merge across the switch to the Oura API by day (`mergeSet`).
  const ouraCloudFrom = source === 'oura_cloud' || source === 'oura_ble' ? await getOuraCloudSwitchDay(db, userId) : null
  await db
    .insert(s.ouraDaily)
    .values(rows.map(r => {
     const v = {
      userId,
      date: r.date,
      readinessScore:            r.readinessScore            ?? null,
      temperatureDeviation:      r.temperatureDeviation      ?? null,
      temperatureTrendDeviation: r.temperatureTrendDeviation ?? null,
      readinessContributors:     r.readinessContributors     ?? null,
      sleepScore:                r.sleepScore                ?? null,
      sleepContributors:         r.sleepContributors         ?? null,
      activityScore:             r.activityScore             ?? null,
      activeCalories:            r.activeCalories            ?? null,
      totalCalories:             r.totalCalories             ?? null,
      equivalentWalkingDistance: r.equivalentWalkingDistance ?? null,
      highActivityTimeSec:       r.highActivityTimeSec       ?? null,
      mediumActivityTimeSec:     r.mediumActivityTimeSec     ?? null,
      lowActivityTimeSec:        r.lowActivityTimeSec        ?? null,
      sedentaryTimeSec:          r.sedentaryTimeSec          ?? null,
      nonWearTimeSec:            r.nonWearTimeSec            ?? null,
      activityContributors:      r.activityContributors      ?? null,
      restingTimeSec:            r.restingTimeSec            ?? null,
      avgMetMinutes:             r.avgMetMinutes             ?? null,
      highActivityMetMinutes:    r.highActivityMetMinutes    ?? null,
      mediumActivityMetMinutes:  r.mediumActivityMetMinutes  ?? null,
      lowActivityMetMinutes:     r.lowActivityMetMinutes     ?? null,
      stressHigh:                r.stressHigh               ?? null,
      recoveryHigh:              r.recoveryHigh             ?? null,
      daySummary:                r.daySummary               ?? null,
      vo2Max:                    r.vo2Max                   ?? null,
      vascularAge:               r.vascularAge              ?? null,
      pulseWaveVelocity:         r.pulseWaveVelocity        ?? null,
      resilienceLevel:           r.resilienceLevel          ?? null,
      resilienceContributors:    r.resilienceContributors   ?? null,
      recommendedBedtimeStart:   r.recommendedBedtimeStart  ?? null,
      recommendedBedtimeEnd:     r.recommendedBedtimeEnd    ?? null,
      sleepTimeStatus:           r.sleepTimeStatus          ?? null,
      sleepTimeRecommendation:   r.sleepTimeRecommendation  ?? null,
      breathingDisturbanceIndex: r.breathingDisturbanceIndex ?? null,
     }
     return { ...v, sourceMap: initialSourceMap(OURA_DAILY_SOURCE_COLS, v, source) }
    }))
    .onConflictDoUpdate({
      target: [s.ouraDaily.userId, s.ouraDaily.date],
      set: {
        ...mergeSet('oura_daily', OURA_DAILY_SOURCE_COLS, source, { ouraCloudFrom }),
        syncedAt: sql`NOW()`,
      },
    })
}

export async function getOuraDaily(db: Db, userId: string, startDate: string, endDate: string): Promise<OuraDailyRow[]> {
  const rows = await db
    .select()
    .from(s.ouraDaily)
    .where(and(
      eq(s.ouraDaily.userId, userId),
      gte(s.ouraDaily.date, startDate),
      lte(s.ouraDaily.date, endDate),
    ))
    .orderBy(asc(s.ouraDaily.date))
  return rows.map(r => ({
    date:                      r.date,
    readinessScore:            r.readinessScore,
    temperatureDeviation:      r.temperatureDeviation,
    temperatureTrendDeviation: r.temperatureTrendDeviation,
    readinessContributors:     r.readinessContributors as Record<string, number | null> | null,
    sleepScore:                r.sleepScore,
    sleepContributors:         r.sleepContributors as Record<string, number | null> | null,
    activityScore:             r.activityScore,
    activeCalories:            r.activeCalories,
    totalCalories:             r.totalCalories,
    equivalentWalkingDistance: r.equivalentWalkingDistance,
    highActivityTimeSec:       r.highActivityTimeSec,
    mediumActivityTimeSec:     r.mediumActivityTimeSec,
    lowActivityTimeSec:        r.lowActivityTimeSec,
    sedentaryTimeSec:          r.sedentaryTimeSec,
    nonWearTimeSec:            r.nonWearTimeSec,
    activityContributors:      r.activityContributors as Record<string, number | null> | null,
    restingTimeSec:            r.restingTimeSec,
    avgMetMinutes:             r.avgMetMinutes,
    highActivityMetMinutes:    r.highActivityMetMinutes,
    mediumActivityMetMinutes:  r.mediumActivityMetMinutes,
    lowActivityMetMinutes:     r.lowActivityMetMinutes,
    stressHigh:                r.stressHigh,
    recoveryHigh:              r.recoveryHigh,
    daySummary:                r.daySummary,
    vo2Max:                    r.vo2Max,
    vascularAge:               r.vascularAge,
    pulseWaveVelocity:         r.pulseWaveVelocity,
    resilienceLevel:           r.resilienceLevel,
    resilienceContributors:    r.resilienceContributors as Record<string, number | null> | null,
    recommendedBedtimeStart:   r.recommendedBedtimeStart,
    recommendedBedtimeEnd:     r.recommendedBedtimeEnd,
    sleepTimeStatus:           r.sleepTimeStatus,
    sleepTimeRecommendation:   r.sleepTimeRecommendation,
    breathingDisturbanceIndex: r.breathingDisturbanceIndex,
  }))
}

/** Oura's latest VO₂ max and vascular age, each from the newest oura_daily row that carries IT, with
 *  its own day, so the UI can stamp "as of <day>" instead of presenting it as current. Oura sends the
 *  two as separate documents on separate days (#3077): taking one row carrying either hid VO₂ max
 *  whenever the newest day had only vascular age. `date` is the newer of the two days. */
export async function getLatestOuraCloudVitals(
  db: Db, userId: string,
): Promise<{ date: string; vo2Max: number | null; vo2MaxDate: string | null; vascularAge: number | null; vascularAgeDate: string | null } | null> {
  const latest = async (col: typeof s.ouraDaily.vo2Max | typeof s.ouraDaily.vascularAge) => {
    const [row] = await db
      .select({ date: s.ouraDaily.date, value: col })
      .from(s.ouraDaily)
      .where(and(eq(s.ouraDaily.userId, userId), isNotNull(col)))
      .orderBy(desc(s.ouraDaily.date))
      .limit(1)
    return row ?? null
  }
  const [vo2, vascular] = await Promise.all([latest(s.ouraDaily.vo2Max), latest(s.ouraDaily.vascularAge)])
  if (!vo2 && !vascular) return null
  const dates = [vo2?.date, vascular?.date].filter((d): d is string => d != null).sort()
  return {
    date: dates[dates.length - 1],
    vo2Max: vo2?.value ?? null, vo2MaxDate: vo2?.date ?? null,
    vascularAge: vascular?.value ?? null, vascularAgeDate: vascular?.date ?? null,
  }
}

/**
 * Q-535 — a redecode run, tracked so the request does not have to wait for it.
 *
 * The route used to await the heaviest pair of calls in the app and exceed the gateway timeout, so
 * Railway returned 502 and the tester printed "redecode failed" for work that had completed
 * (measured: `scanned=1098158`, every `sleep_sessions` row stamped *after* the 502). A false failure
 * invites a retry, and a retry is another full-history pass of the operation whose own comment names
 * it as the event-loop starvation that took production down.
 *
 * One in-flight job per user, enforced by a partial unique index: the 4/min rate limit does not stop
 * two overlapping runs, and two concurrent full-history re-aggregates are exactly the load this
 * exists to prevent.
 */
export interface RedecodeJob {
  id: number
  startedAt: Date
  finishedAt: Date | null
  opts: Record<string, unknown>
  result: Record<string, unknown> | null
  error: string | null
  /** LA-56: when the staleness reaper gave up. Non-null alongside a `result` means the run outran
   *  the window and finished anyway — the case that used to be discarded. */
  reapedAt: Date | null
}

const REDECODE_JOB_COLS = {
  id: s.ouraRedecodeJobs.id,
  startedAt: s.ouraRedecodeJobs.startedAt,
  finishedAt: s.ouraRedecodeJobs.finishedAt,
  opts: s.ouraRedecodeJobs.opts,
  result: s.ouraRedecodeJobs.result,
  error: s.ouraRedecodeJobs.error,
  reapedAt: s.ouraRedecodeJobs.reapedAt,
}

const asJob = (r: {
  id: number; startedAt: Date; finishedAt: Date | null; opts: unknown; result: unknown
  error: string | null; reapedAt: Date | null
}): RedecodeJob => ({
  id: r.id,
  startedAt: r.startedAt,
  finishedAt: r.finishedAt,
  opts: (r.opts as Record<string, unknown>) ?? {},
  result: (r.result as Record<string, unknown> | null) ?? null,
  error: r.error,
  reapedAt: r.reapedAt,
})

/**
 * Never starts a second run while one is in flight (see the unique index). When one is running:
 *
 * - it is returned with `alreadyRunning: true` if it writes everything `opts` asks for, so the
 *   caller can follow it;
 * - otherwise `refused: true` and nothing is inserted. Issue 2383: a request used to follow a
 *   redecode that did not write what it asked for (then the step backfill, retired in #2862), its
 *   correction never ran, and the screen said it had. The rule is `canFollowRunningRedecode` in `lib/oura-ble/redecode-job-kind.ts`.
 *
 * Two requests racing past the read both try the insert; the index lets one through and the other
 * gets no row back, then reads the winner and applies the same rule rather than surfacing a 500.
 */
export async function startRedecodeJob(
  db: Db, userId: string, opts: Record<string, unknown>,
): Promise<{ job: RedecodeJob; alreadyRunning: boolean; refused: boolean }> {
  const requested = redecodeJobKind(opts)
  const decide = (running: RedecodeJob) => canFollowRunningRedecode(requested, redecodeJobKind(running.opts))
    ? { job: running, alreadyRunning: true, refused: false }
    : { job: running, alreadyRunning: true, refused: true }

  // Two attempts: the second covers a run that finished between our read and our insert.
  for (let attempt = 0; attempt < 2; attempt++) {
    const running = await getRunningRedecodeJob(db, userId)
    if (running) return decide(running)
    const [row] = await db
      .insert(s.ouraRedecodeJobs)
      .values({ userId, opts })
      .onConflictDoNothing()
      .returning(REDECODE_JOB_COLS)
    if (row) return { job: asJob(row), alreadyRunning: false, refused: false }
  }
  const running = await getRunningRedecodeJob(db, userId)
  if (running) return decide(running)
  throw new Error('could not start or find a redecode job')
}

export async function getRunningRedecodeJob(db: Db, userId: string): Promise<RedecodeJob | null> {
  const [row] = await db
    .select(REDECODE_JOB_COLS)
    .from(s.ouraRedecodeJobs)
    .where(and(eq(s.ouraRedecodeJobs.userId, userId), isNull(s.ouraRedecodeJobs.finishedAt)))
    .limit(1)
  return row ? asJob(row) : null
}

/** User-scoped by id AND user: a job id is returned to a client, so it must not be readable across
 *  accounts just because it was guessed. */
export async function getRedecodeJob(db: Db, userId: string, id: number): Promise<RedecodeJob | null> {
  const [row] = await db
    .select(REDECODE_JOB_COLS)
    .from(s.ouraRedecodeJobs)
    .where(and(eq(s.ouraRedecodeJobs.userId, userId), eq(s.ouraRedecodeJobs.id, id)))
    .limit(1)
  return row ? asJob(row) : null
}

export async function getLatestRedecodeJob(db: Db, userId: string): Promise<RedecodeJob | null> {
  const [row] = await db
    .select(REDECODE_JOB_COLS)
    .from(s.ouraRedecodeJobs)
    .where(eq(s.ouraRedecodeJobs.userId, userId))
    .orderBy(desc(s.ouraRedecodeJobs.startedAt))
    .limit(1)
  return row ? asJob(row) : null
}

/**
 * Close a job with its outcome.
 *
 * **A REAPED ROW IS STILL CLOSED HERE (LA-56).** This used to filter `isNull(finishedAt)`, which the
 * reaper has already set — so a run that finished after being declared abandoned discarded its own
 * result, and the work landed while the record said it had failed. That is the one state worse than
 * either truth, and it is not hypothetical: every full-history redecode that has ever run was
 * reaped at the 30-minute window, so a late success has never had anywhere to go.
 *
 * `reapedAt` preserves what happened rather than papering over it: the row still carries the moment
 * the reaper gave up on it, so "this took longer than the staleness window" stays legible next to
 * the result that eventually arrived. A row that was never reaped keeps `reapedAt` null.
 *
 * A job that genuinely finished and recorded a result stays immutable: only an open row, or a
 * reaped row that never got an outcome, can be closed here.
 */
export async function finishRedecodeJob(
  db: Db, id: number, result: Record<string, unknown> | null, error: string | null,
): Promise<void> {
  await db
    .update(s.ouraRedecodeJobs)
    // #3673: the writer scrubs, so a caller that forgets cannot store a parameter or an echoed value.
    .set({ finishedAt: new Date(), result: result === null ? null : scrubStringsDeep(result), error: error === null ? null : scrubErrorText(error) })
    .where(and(
      eq(s.ouraRedecodeJobs.id, id),
      // Open, or reaped-and-still-outcomeless. A job that genuinely finished and recorded a result
      // stays immutable — that guarantee predates this change and a duplicate callback must not
      // clobber a good result.
      or(isNull(s.ouraRedecodeJobs.finishedAt), and(
        isNotNull(s.ouraRedecodeJobs.reapedAt),
        isNull(s.ouraRedecodeJobs.result),
      )),
    ))
}

/**
 * A job whose process died mid-run would otherwise stay `running` forever — and, because of the
 * one-at-a-time index, would block every future redecode. Closed on read rather than by a sweeper:
 * there is no cron layer in this app, and the only reader that matters is the one asking whether it
 * may start another.
 */
export const REDECODE_JOB_STALE_MS = 30 * 60_000

export async function reapStaleRedecodeJobs(db: Db, userId: string, nowMs = Date.now()): Promise<number> {
  const rows = await db
    .update(s.ouraRedecodeJobs)
    .set({
      finishedAt: new Date(nowMs),
      reapedAt: new Date(nowMs),
      error: 'abandoned — no result recorded before the staleness window elapsed (the process most likely restarted mid-run)',
    })
    .where(and(
      eq(s.ouraRedecodeJobs.userId, userId),
      isNull(s.ouraRedecodeJobs.finishedAt),
      lt(s.ouraRedecodeJobs.startedAt, new Date(nowMs - REDECODE_JOB_STALE_MS)),
    ))
    .returning({ id: s.ouraRedecodeJobs.id })
  return rows.length
}

/**
 * Q-314 — the owner's declaration that the ring was deliberately re-keyed.
 *
 * A re-key restarts the ring's own clock, and the app cannot tell that apart from a history
 * re-drain by counter shape alone: both make a batch's max ds fall below the epoch's high-water
 * mark, and reading a re-drain as a reset re-timed the whole sleep history twice. A re-key is a
 * deliberate act done with `open_oura` on a laptop, so it is declared rather than guessed.
 *
 * At most one may be outstanding, enforced by a partial unique index — a second declaration cannot
 * mean anything the first does not, and two pending rows would open two epochs on two drains.
 */
export async function declareOuraRekey(db: Db, userId: string, note: string | null): Promise<{
  id: number; declaredAt: Date; alreadyPending: boolean
}> {
  const existing = await getPendingRekeyDeclaration(db, userId)
  // Idempotent rather than an error: pressing twice is the likeliest mistake, and the honest answer
  // is "one is already waiting", not a failure that invites a third press.
  if (existing) return { ...existing, alreadyPending: true }
  const [row] = await db
    .insert(s.ouraBleRekeyDeclarations)
    .values({ userId, note })
    .returning({ id: s.ouraBleRekeyDeclarations.id, declaredAt: s.ouraBleRekeyDeclarations.declaredAt })
  return { ...row, alreadyPending: false }
}

export async function getPendingRekeyDeclaration(db: Db, userId: string): Promise<{ id: number; declaredAt: Date } | null> {
  const [row] = await db
    .select({ id: s.ouraBleRekeyDeclarations.id, declaredAt: s.ouraBleRekeyDeclarations.declaredAt })
    .from(s.ouraBleRekeyDeclarations)
    .where(and(eq(s.ouraBleRekeyDeclarations.userId, userId), isNull(s.ouraBleRekeyDeclarations.consumedAt)))
    .limit(1)
  return row ?? null
}

/** Marked consumed only once the anchor for `epoch` is written — see the ingest path. */
export async function consumeRekeyDeclaration(db: Db, id: number, epoch: number): Promise<void> {
  await db
    .update(s.ouraBleRekeyDeclarations)
    .set({ consumedAt: new Date(), openedEpoch: epoch })
    .where(and(eq(s.ouraBleRekeyDeclarations.id, id), isNull(s.ouraBleRekeyDeclarations.consumedAt)))
}

/** Cancel a declaration made by mistake, before any drain has acted on it. Scoped to the user and
 *  to the un-consumed row, so it can never retract an epoch that already exists. */
export async function cancelPendingRekeyDeclaration(db: Db, userId: string): Promise<boolean> {
  const rows = await db
    .delete(s.ouraBleRekeyDeclarations)
    .where(and(eq(s.ouraBleRekeyDeclarations.userId, userId), isNull(s.ouraBleRekeyDeclarations.consumedAt)))
    .returning({ id: s.ouraBleRekeyDeclarations.id })
  return rows.length > 0
}

/**
 * Has the ring ever reported at all?
 *
 * Split out from `getLatestOuraBleMeasuredAt` in Q-541 Task 7, because `/api/oura/stats` was using
 * "we can name a last-measured time" as a proxy for "the ring is connected", and those stopped being
 * the same question once the time became derived: a user with frames but no resolvable clock anchor
 * has a ring, and would have silently lost the Health tab's entire Ring section
 * (`oura-section.tsx` returns null on `!connected`) with nothing failing anywhere.
 *
 * Existence is also the cheaper query — `EXISTS` stops at the first row where the old path took a
 * `max()` — and it covers both tiers, so a ring whose whole history has been packed still counts.
 */
export async function hasOuraBleSamples(db: Db, userId: string): Promise<boolean> {
  const [[hot], [packed]] = await Promise.all([
    db.select({ one: sql<number>`1` }).from(s.ouraRawSamples).where(eq(s.ouraRawSamples.userId, userId)).limit(1),
    db.select({ one: sql<number>`1` }).from(s.ouraRawPacked).where(eq(s.ouraRawPacked.userId, userId)).limit(1),
  ])
  return hot != null || packed != null
}

/**
 * The recent-source facts behind `connectedSources` (issue 2613): existence checks, each a
 * `LIMIT 1` probe scoped by `user_id` and bounded by `since`. The ring fact is `hasOuraBleSamples`, so it is
 * not repeated here. The two heart-rate probes use `oura_heartrate_user_source_ts_idx`
 * `(user_id, source, timestamp)` (#3793, migration 202611150713): one descent per source value, and
 * the first entry at or after `since` answers the check. On the primary key `(user_id, timestamp)`
 * alone, a window with no match was read row by row, or the whole table seq-scanned.
 */
export async function getRecentSourceFacts(db: Db, userId: string, since: Date) {
  const hr = s.ouraHeartrate
  const hc = s.healthConnectIntervals
  const records = s.healthConnectRecords
  const hrRow = (sources: string[]) => db.select({ one: sql<number>`1` }).from(hr)
    .where(and(eq(hr.userId, userId), gte(hr.timestamp, since), inArray(hr.source, sources))).limit(1)
  // #3117: the native app's Health Connect import labels its heart rate `health_connect_native` and
  // keeps its records in `health_connect_records`; the web app's is `health_connect` and
  // `health_connect_intervals`. Either one is Health Connect, or a native user reads as unconnected.
  const [[strap], [hcHr], [hcInterval], [hcRecord]] = await Promise.all([
    hrRow(['chest_strap']),
    hrRow(['health_connect', 'health_connect_native']),
    db.select({ one: sql<number>`1` }).from(hc).where(and(eq(hc.userId, userId), gte(hc.startAt, since))).limit(1),
    db.select({ one: sql<number>`1` }).from(records)
      .where(and(eq(records.userId, userId), isNull(records.deletedAt), gte(records.startAt, since))).limit(1),
  ])
  return {
    strapHeartRate: strap != null,
    healthConnectHeartRate: hcHr != null,
    healthConnectIntervals: hcInterval != null || hcRecord != null,
  }
}

/**
 * When the ring last recorded anything, in wall clock.
 *
 * Q-541 Task 7 / Q-534: derived from `max(ring_timestamp_ds)` through the clock anchors, not read
 * from the stored `measured_at` column. This was the second and last reader of
 * `idx_oura_raw_samples_user_measured` — 136 MB, and the index that made a `measured_at` re-stamp
 * rewrite 681,005 rows with zero HOT updates and fill the disk.
 *
 * It is also the more correct answer twice over. The stored column is a derivation frozen at write
 * time, so it goes stale whenever the clock model changes — which it has, twice (Q-71, Q-536) — and
 * a packed frame does not carry the column at all, so a `max(measured_at)` would report the hot
 * window's edge as the ring's last activity.
 */
export async function getLatestOuraBleMeasuredAt(db: Db, userId: string): Promise<Date | null> {
  const [[hot], [packed], anchorRows] = await Promise.all([
    db
      .select({ maxDs: sql<number | null>`max(${s.ouraRawSamples.ringTimestampDs})::bigint` })
      .from(s.ouraRawSamples)
      .where(eq(s.ouraRawSamples.userId, userId)),
    db
      .select({ maxDs: sql<number | null>`max(${s.ouraRawPacked.maxDs})::bigint` })
      .from(s.ouraRawPacked)
      .where(eq(s.ouraRawPacked.userId, userId)),
    db
      .select({
        epoch: s.ouraBleClockAnchors.epoch,
        anchorDs: s.ouraBleClockAnchors.anchorDs,
        anchorUtc: s.ouraBleClockAnchors.anchorUtc,
      })
      .from(s.ouraBleClockAnchors)
      .where(eq(s.ouraBleClockAnchors.userId, userId))
      .orderBy(asc(s.ouraBleClockAnchors.anchorDs)),
  ])

  const candidates = [hot?.maxDs, packed?.maxDs]
    .map(v => (v == null ? null : Number(v)))
    .filter((v): v is number => v != null)
  if (candidates.length === 0) return null

  const anchors: ClockAnchor[] = anchorRows.map(r => ({
    epoch: r.epoch, anchorDs: Number(r.anchorDs), anchorUtcMs: new Date(r.anchorUtc).getTime(),
  }))
  const ms = resolveDsToMs(Math.max(...candidates), anchors)
  return ms != null ? new Date(ms) : null
}

// ── Sleep ──────────────────────────────────────────────────────────────────────

/**
 * Issue 2546. How the ring rollup writes its own nights. It used to hard-delete every BLE row on the
 * wake-days it re-rolled and insert a fresh set, so each pass minted new ids and a device that had
 * already pulled the old ones kept them as ghost rows (a hard delete never reaches a device). Now
 * the rollup upserts with `replaceOwnBle` and tombstones only the BLE rows the pass did not
 * reproduce (`tombstoneBleSleepNightsExcept`). A night re-detected at the same `sleep_start` keeps
 * its id, and the upsert REPLACES it: every column takes the new value, as the old delete +
 * reinsert did, rather than going through the rank merge (which keeps a stored value wherever the
 * new one is null, and never moves a device row's `date` or `sleep_end`).
 */
export interface UpsertOuraSleepOptions {
  /** Replace, rather than rank-merge into, a live row this rollup owns (`oura_id LIKE 'ble:%'`). */
  replaceOwnBle?: boolean
  /**
   * Replace, rather than rank-merge into, a live row holding the same Oura Cloud id (#2895 review).
   * Oura re-analyses a night and re-sends it under its id; the rank merge never moves a device row's
   * `date` or `sleep_end`, so a night Oura moved would keep its old end and day.
   */
  replaceOwnCloud?: boolean
}

export async function upsertOuraSleep(
  db: Db, userId: string, sessions: OuraSleepUpsertRow[], source: HealthSource, opts: UpsertOuraSleepOptions = {},
): Promise<void> {
  if (sessions.length === 0) return
  // Two re-segmentations of the same night reach here with one `sleep_start` — the conflict target
  // — and would reject the whole batch (21000). Every row shares `source`, so the rank arm reduces
  // to "newer non-null wins": `keepLatestNonNull` is that arm, applied before `initialSourceMap`
  // reads the merged values.
  const collapsed = collapseOnConflict(sessions, r => r.sleepStart.getTime(), keepLatestNonNull)
  const merged = mergeSet('sleep_sessions', OURA_SLEEP_SOURCE_COLS, source)
  await db
    .insert(s.sleepSessions)
    .values(collapsed.map(r => {
     const v = {
      userId,
      date:             r.date,
      sleepStart:       r.sleepStart,
      sleepEnd:         r.sleepEnd,
      durationHours:    r.durationHours    ?? null,
      deepSleepHours:   r.deepSleepHours   ?? null,
      remSleepHours:    r.remSleepHours    ?? null,
      lightSleepHours:  r.lightSleepHours  ?? null,
      awakHours:        r.awakHours        ?? null,
      ouraId:           r.ouraId          ?? null,
      efficiency:       r.efficiency       ?? null,
      onsetLatencySec:  r.onsetLatencySec  ?? null,
      averageHrvMs:     r.averageHrvMs     ?? null,
      avgHeartRate:     r.avgHeartRate     != null ? Math.round(r.avgHeartRate)     : null,
      lowestHeartRate:  r.lowestHeartRate  != null ? Math.round(r.lowestHeartRate)  : null,
      restlessPeriods:  r.restlessPeriods  ?? null,
      sleepScore:       r.sleepScore       ?? null,
      respiratoryRate:  r.respiratoryRate  ?? null,
      sleepPhase5Min:   r.sleepPhase5Min   ?? null,
      timeInBedHours:   r.timeInBedHours   ?? null,
     }
     return { ...v, sourceMap: initialSourceMap(OURA_SLEEP_SOURCE_COLS, v, source) }
    }))
    // Conflict on (user_id, sleep_start) — handles both:
    // 1. Merging Oura data into an existing Samsung Health row for the same night
    // 2. Re-syncing an existing Oura row (same oura_id → same sleep_start)
    .onConflictDoUpdate({
      target: [s.sleepSessions.userId, s.sleepSessions.sleepStart],
      set: replaceWhen({
        ...merged,
        // #2338. A device night that starts at the very instant a typed-in night does IS that night,
        // measured, and a device night always wins over a typed one. The manual row carries no
        // `source_map`, so every field the device sends already wins the rank merge above; these
        // take over the three a typed night set that the merge does not rank (its date, its end and
        // its time in bed) and stop the row reading as manual. Device rows are unaffected: the CASE
        // keeps their stored value.
        date:           sql.raw(`CASE WHEN sleep_sessions.manual_entry THEN EXCLUDED.date ELSE sleep_sessions.date END`),
        sleepEnd:       sql.raw(`CASE WHEN sleep_sessions.manual_entry THEN EXCLUDED.sleep_end ELSE sleep_sessions.sleep_end END`),
        timeInBedHours: sql`CASE WHEN sleep_sessions.manual_entry THEN EXCLUDED.time_in_bed_hours ELSE ${merged.timeInBedHours} END`,
        manualEntry:    sql`false`,
        // Issue 2606. A typed night the user REMOVED that a device then measures at the same start
        // becomes that device night, visible: the user removed their guess, not the measurement, and
        // a device night always wins. Only manual rows are ever tombstoned, so a device row keeps
        // its value (NULL).
        //
        // Issue 2546: the ring rollup tombstones its own nights too, and a device write landing on a
        // tombstoned row's start means that night exists again. So a device write always leaves the
        // row live: a tombstoned row is revived (same id) rather than shadowed by a second row.
        deletedAt:      sql`NULL`,
        updatedAt: sql`NOW()`,
      }),
    })

  // A tombstoned row is dead, so the write that revives it is what a fresh INSERT would have been:
  // every column (date, window, provenance) takes the incoming value instead of merging with the
  // removed row's. The rollup's `replaceOwnBle` does the same to the live BLE rows it re-rolls
  // (issue 2546). `manual_sleep_start` is not in the set, so a bedtime the user recorded survives.
  function replaceWhen(set: Record<string, SQL>): Record<string, SQL> {
    const own: string[] = ['sleep_sessions.deleted_at IS NOT NULL']
    if (opts.replaceOwnBle) own.push(`(sleep_sessions.oura_id LIKE 'ble:%' AND NOT sleep_sessions.manual_entry)`)
    if (opts.replaceOwnCloud) {
      own.push(`(sleep_sessions.oura_id = EXCLUDED.oura_id AND sleep_sessions.oura_id NOT LIKE 'ble:%' AND NOT sleep_sessions.manual_entry)`)
    }
    const cond = sql.raw(`(${own.join(' OR ')})`)
    const fresh: [string, string][] = [
      ['date', 'date'], ['sleepEnd', 'sleep_end'], ['sourceMap', 'source_map'],
      ...OURA_SLEEP_SOURCE_COLS.map(c => [c.prop, c.col] as [string, string]),
    ]
    const out: Record<string, SQL> = { ...set }
    // #3374: ours is computed after the write, never sent with it, so a revived row starts without one.
    out.overnightHrvMs = sql.raw(`CASE WHEN sleep_sessions.deleted_at IS NOT NULL THEN NULL ELSE sleep_sessions.overnight_hrv_ms END`)
    for (const [prop, col] of fresh) {
      out[prop] = sql`CASE WHEN ${cond} THEN ${sql.raw(`EXCLUDED.${col}`)} ELSE ${set[prop]} END`
    }
    return out
  }
}

/**
 * Oura Cloud sleep periods into `sleep_sessions` (#2859), source `oura_cloud`, keyed by Oura's own id.
 *
 * Two things the plain upsert does not do:
 *  - **Oura may move a period's start** when it re-analyses a night, keeping the id. The row holding
 *    the id is moved to the new start first (when that start is free), so the id's row is updated in
 *    place instead of the insert failing on `sleep_sessions_user_oura_id_key`; the upsert then
 *    replaces that row (`replaceOwnCloud`), so its end and day follow too. When the new start is held
 *    by a TOMBSTONED row instead, the moving row is tombstoned and gives up the id, and the upsert
 *    revives the tombstone at the new start under it (#3080: leaving both rows holding the id broke
 *    that unique key and 503'd the webhook on every retry).
 *  - **Another row that overlaps the period is decided by the ladder, per night** (#3080,
 *    `nightYieldsToOuraCloud`). One night must not be two rows: `sleep-night.ts` would read a second
 *    row as a second fragment. A row that ranks above the Cloud feed keeps the night and the period is
 *    skipped (counted; the caller reports it). Every other overlapping row yields: it is tombstoned,
 *    never deleted, so a device that holds it learns it is gone, and the period is written. Today the
 *    only row that keeps a night is the ring's (`oura_ble`) before the switch day; Health Connect and
 *    Apple Health rank below Oura, and another Oura period with a different id is a stale version of
 *    the same night (a re-issued id, or a revision that widened over a fragment).
 *  - **A manual night is left alone** (Orchestrator's decision on #3106). A device night always wins
 *    over a typed one (#2338), but by being read over it, not by tombstoning it:
 *    `preferDeviceNights` hides a typed night a device night covers on every reader, and shows it
 *    again if the device night goes. Tombstoned here, it never came back when Oura later deleted or
 *    retyped its period, and the date read as no night at all.
 *  - **The switch day** (#2998): from the day the user moved to the Oura API the ring has stopped
 *    sending, so a ring night dated that day or later is at best the partial night the last frames
 *    made, and it yields like the rest. `dropBleNightsOuraCloudHolds` keeps a later ring re-roll, and
 *    `settleNights` a later Health Connect or Apple Health sync (#3115), from taking the night back.
 */
export async function upsertOuraCloudSleep(
  db: Db, userId: string, rows: OuraSleepUpsertRow[],
): Promise<{ written: number; skippedOverlap: number; yielded: number; movedFrom?: string[] }> {
  // #5227: the days a period left, which no incoming document names any more.
  const movedFrom = new Set<string>()
  const { kept, skipped, yielded } = await settleNights(db, userId, rows.filter(r => r.ouraId), 'oura_cloud', {
    ownId: r => r.ouraId,
    includeSameStart: true,
    sameSource: 'replace',
    write: async r => {
      // #2210: read before anything below moves or replaces the night.
      const before = await readLiveCloudNight(db, userId, r.ouraId!)
      const start = r.sleepStart.toISOString()
      const moved = await db.execute(sql`
        UPDATE sleep_sessions h
           SET sleep_start = ${start}::timestamptz, updated_at = NOW()
         WHERE h.user_id = ${userId} AND h.oura_id = ${r.ouraId} AND NOT h.manual_entry
           AND h.sleep_start <> ${start}::timestamptz
           AND NOT EXISTS (SELECT 1 FROM sleep_sessions t WHERE t.user_id = ${userId} AND t.sleep_start = ${start}::timestamptz)`)
      if ((moved.rowCount ?? 0) === 0) {
        // #3080: the new start is held by a tombstoned row, so the move above could not happen. The row
        // still holding the id at its old start gives the id up and is tombstoned there; the upsert
        // below then revives the tombstone at the new start under the id. Without this, two rows would
        // hold one Oura id and the write would fail the unique key on every retry.
        await db.execute(sql`
          UPDATE sleep_sessions h
             SET oura_id = NULL, deleted_at = COALESCE(h.deleted_at, NOW()), updated_at = NOW()
           WHERE h.user_id = ${userId} AND h.oura_id = ${r.ouraId} AND NOT h.manual_entry
             AND h.sleep_start <> ${start}::timestamptz
             AND EXISTS (SELECT 1 FROM sleep_sessions t WHERE t.user_id = ${userId}
                          AND t.sleep_start = ${start}::timestamptz AND t.deleted_at IS NOT NULL)`)
      }
      // The row now at this start is either new or this id's own (moved above, or never moved), so it
      // takes Oura's latest version whole: end, day and every measured field. Written inside the
      // settle loop, so a later period in the same batch sees it as an overlap (#3106 review: a batch
      // holding a stale and a new version of one night used to leave both live).
      await upsertOuraSleep(db, userId, [r], 'oura_cloud', { replaceOwnCloud: true })
      if (before) await recordSleepRevision(db, userId, before)
      if (before && before.date !== r.date) movedFrom.add(before.date)
    },
  })
  return { written: kept.length, skippedOverlap: skipped, yielded, ...(movedFrom.size ? { movedFrom: [...movedFrom] } : {}) }
}

// ── #2210: a night Oura revised is recorded, not just replaced ─────────────────────────────────
// The fields that make a night what it is. Not Oura's own `sleep_score` (never ours, and Oura
// re-scores without changing the night; `rescore-nights.ts` leaves it out of its fingerprint too),
// and not ids, stamps or provenance.
const SLEEP_REVISION_FIELDS = [
  'date', 'sleepStart', 'sleepEnd', 'durationHours', 'deepSleepHours', 'remSleepHours', 'lightSleepHours',
  'awakHours', 'efficiency', 'onsetLatencySec', 'averageHrvMs', 'avgHeartRate', 'lowestHeartRate',
  'restlessPeriods', 'respiratoryRate', 'sleepPhase5Min', 'timeInBedHours',
] as const

type SleepRevisionFields = Pick<typeof s.sleepSessions.$inferSelect, typeof SLEEP_REVISION_FIELDS[number]>
export type StoredCloudNight = SleepRevisionFields & { id: string; ouraId: string | null }

const revisionValue = (v: unknown) => (v instanceof Date ? v.toISOString() : v ?? null)

/** The fields whose value differs between two reads of one night, as `{ field: { old, new } }`; null when none do. */
export function sleepRevisionChanges(before: SleepRevisionFields, after: SleepRevisionFields): Record<string, { old: unknown; new: unknown }> | null {
  const out: Record<string, { old: unknown; new: unknown }> = {}
  for (const f of SLEEP_REVISION_FIELDS) {
    const o = revisionValue(before[f]), n = revisionValue(after[f])
    if (o !== n) out[f] = { old: o, new: n }
  }
  return Object.keys(out).length > 0 ? out : null
}

/** The live, non-manual night holding this Oura Cloud id, or null (a first write, or a tombstoned night coming back). */
async function readLiveCloudNight(db: Db, userId: string, ouraId: string): Promise<StoredCloudNight | null> {
  const t = s.sleepSessions
  const [row] = await db.select().from(t)
    .where(and(eq(t.userId, userId), eq(t.ouraId, ouraId), isNull(t.deletedAt), eq(t.manualEntry, false)))
    .limit(1)
  return row ?? null
}

/**
 * After a replace: reads the night again and, if any tracked value differs from `before`, appends one
 * `sleep_session_revisions` row. A re-delivery with the same values records nothing. A failure is
 * logged and never fails the sleep write it follows.
 */
async function recordSleepRevision(db: Db, userId: string, before: StoredCloudNight): Promise<void> {
  try {
    const t = s.sleepSessions
    const [after] = await db.select().from(t).where(and(eq(t.id, before.id), isNull(t.deletedAt))).limit(1)
    if (!after) return
    const changes = sleepRevisionChanges(before, after)
    if (!changes) return
    await db.insert(s.sleepSessionRevisions).values({
      userId, sleepSessionId: after.id, ouraId: after.ouraId, day: after.date, source: 'oura_cloud', changes,
    })
  } catch (err) {
    errorLog('[oura-sleep-revisions] could not record a revision:', err instanceof Error ? err.message : String(err))
  }
}

/**
 * The source and night rank of a stored night (#3080, #3115): the ring's own rows rank as `oura_ble`
 * except from the switch day (#2998), when they are partial leftovers that rank below everything;
 * any other row by the source of its duration (`source_map`), or Oura Cloud for a legacy row that
 * carries an Oura id and no source.
 */
function storedNight(
  row: { ouraId: string | null; manualEntry: boolean; date: string; source: string | null },
  switchDay: string | null,
): { source: string | null; rank: number } {
  const ring = row.ouraId?.startsWith('ble:') === true && !row.manualEntry
  if (ring && !beforeSourceSwitch(row.date, switchDay)) return { source: 'oura_ble', rank: -Infinity }
  const source = ring ? 'oura_ble' : row.source ?? (row.ouraId != null ? 'oura_cloud' : null)
  return { source, rank: nightSourceRank(source, row.manualEntry) }
}

/**
 * #3080: whether a stored night that overlaps an Oura Cloud period gives way to it, by the source
 * ladder applied per night (`source-rank.ts`, read through `nightSourceRank`). The ring keeps its
 * night only before the switch day (#2998): from that day its nights are partial leftovers.
 */
export function nightYieldsToOuraCloud(
  row: { ouraId: string | null; manualEntry: boolean; date: string; source: string | null },
  switchDay: string | null,
): boolean {
  return storedNight(row, switchDay).rank <= nightSourceRank('oura_cloud', false)
}

export interface SettleNightsOptions<T> {
  /** Leaves this writer's own rows to it: rows whose `oura_id` starts with this (the native rebuild,
   *  which tombstones its own stale nights). */
  ownPrefix?: string
  /** Leaves the row holding this incoming night's own id to its writer (Oura Cloud's period id). */
  ownId?: (row: T) => string | null | undefined
  /** Also settles a row at the very same start, which the writer then revives or replaces (Oura
   *  Cloud). By default a same-start row is left to the upsert's field-by-field merge. */
  includeSameStart?: boolean
  /** When the stored overlapping night is from this same source: `replace` takes the night over
   *  (Oura re-issues and re-cuts its periods under new ids); `longer` keeps whichever has more sleep,
   *  so a fragment the same app sends later does not replace the whole night. Default `longer`. */
  sameSource?: 'replace' | 'longer'
  /** Called for each kept night before the next is settled, so a later night in the batch sees it. */
  write?: (row: T) => Promise<void>
}

/**
 * #3080, #3115: the night ladder, the one helper every night writer goes through: Oura Cloud
 * (`upsertOuraCloudSleep`), `/api/sync-health` (`saveSleepSession`) and the native rebuild.
 *
 * Each incoming night is kept only if no live night overlapping it outranks it (`storedNight`). A
 * tie with a different source keeps the night already stored, so another app's copy of a night we
 * hold does not take it over. The same source decides by `sameSource`. A night it outranks, or the
 * same source's night it beats, is tombstoned, never deleted, so one night stays one row:
 * `sleep-night.ts` would sum a second row into the night as another fragment. A typed night is left
 * alone: `preferDeviceNights` hides it on read, and shows it again if the device night goes.
 *
 * Apple Health through `/api/sync-health` and through the native rebuild share the source
 * `apple_health`, so between them the same-source rule applies: the longer night stays rather than
 * the later one, which keeps them from taking a night in turns.
 */
export async function settleNights<T extends { sleepStart: Date; sleepEnd: Date; durationHours?: number | null }>(
  db: Db, userId: string, rows: T[], source: HealthSource, opts: SettleNightsOptions<T> = {},
): Promise<{ kept: T[]; yielded: number; skipped: number }> {
  if (rows.length === 0) return { kept: [], yielded: 0, skipped: 0 }
  const incoming = nightSourceRank(source, false)
  const switchDay = await getOuraCloudSwitchDay(db, userId)
  const hoursOf = (start: Date, end: Date, duration: number | null | undefined) =>
    duration ?? (end.getTime() - start.getTime()) / 3_600_000
  const kept: T[] = []
  let yielded = 0
  let skipped = 0
  for (const r of rows) {
    const start = r.sleepStart.toISOString()
    const own = opts.ownId?.(r) ?? null
    const overlapping = await db.execute<{ id: string; oura_id: string | null; date: string; source: string | null; hours: number }>(sql`
      SELECT o.id, o.oura_id, o.date::text AS date, o.source_map->>'duration_hours' AS source,
             COALESCE(o.duration_hours, EXTRACT(EPOCH FROM (o.sleep_end - o.sleep_start)) / 3600)::float8 AS hours
        FROM sleep_sessions o
       WHERE o.user_id = ${userId} AND o.deleted_at IS NULL AND NOT o.manual_entry
         AND o.sleep_start < ${r.sleepEnd.toISOString()}::timestamptz AND o.sleep_end > ${start}::timestamptz
         ${opts.includeSameStart ? sql`` : sql`AND o.sleep_start <> ${start}::timestamptz`}
         ${own != null ? sql`AND o.oura_id IS DISTINCT FROM ${own}` : sql``}
         ${opts.ownPrefix ? sql`AND (o.oura_id IS NULL OR o.oura_id NOT LIKE ${opts.ownPrefix + '%'})` : sql``}`)
    const stored = overlapping.rows.map(o => ({
      id: o.id,
      hours: Number(o.hours),
      ...storedNight({ ouraId: o.oura_id, manualEntry: false, date: o.date, source: o.source }, switchDay),
    }))
    const mine = hoursOf(r.sleepStart, r.sleepEnd, r.durationHours)
    const holds = (o: (typeof stored)[number]) =>
      o.rank > incoming ||
      (o.rank === incoming && o.source !== source) ||
      (o.rank === incoming && opts.sameSource !== 'replace' && o.hours > mine)
    if (stored.some(holds)) { skipped++; continue }
    if (stored.length > 0) {
      const gone = await db.update(s.sleepSessions)
        .set({ deletedAt: sql`NOW()`, updatedAt: sql`NOW()` })
        .where(and(eq(s.sleepSessions.userId, userId), isNull(s.sleepSessions.deletedAt), inArray(s.sleepSessions.id, stored.map(o => o.id))))
        .returning({ id: s.sleepSessions.id })
      yielded += gone.length
    }
    await opts.write?.(r)
    kept.push(r)
  }
  return { kept, yielded, skipped }
}

/** A day's main Oura Cloud period, as `body_metrics` reads it (#3080). */
export interface MainSleepPeriod {
  /** The `sleep_sessions` row this period is, where our overnight figure is stored (#3374). */
  sleepSessionId: string
  date: string
  /** Oura's own per-night average, as stored on `sleep_sessions`. Kept beside ours, not used for the night. */
  averageHrvMs: number | null
  lowestHeartRate: number | null
  /** #3075: our overnight HRV from the period's stored 5-minute series, or null when it holds none. */
  overnightHrvMs: number | null
  /** #3075 stage 2: recovery-index hours from the period's stored 5-minute heart-rate series, or null when it is missing or not usable. */
  overnightRecoveryIndexHours: number | null
  /** #3075 stage 3: the period's own onset, final wake, awakenings and WASO from its 30-second hypnogram, or null when it is missing or not usable. */
  sleepShape: OuraSleepShape | null
}

/**
 * #3080. Each wake date's main Oura Cloud period, the one whose HRV and resting heart rate stand for
 * the night in `body_metrics`: the longest live `long_sleep`, else the longest live `sleep` period
 * that is a night window in the user's timezone (a short night Oura typed `sleep`, #3061). Never a
 * `late_nap`, and never a `sleep` period outside the night band: those are naps, and a nap's values
 * would feed the readiness baselines and the "last night" resting HR (#3106 review). Chosen from every
 * stored period of the day, so the answer does not depend on which webhook arrived last. Dates with
 * no qualifying period are absent.
 */
export async function getOuraMainSleepPeriods(
  db: Db, userId: string, dates: string[], tz: string,
): Promise<MainSleepPeriod[]> {
  if (dates.length === 0) return []
  const rows = await db.execute<{
    id: string; date: string; sleep_type: string; sleep_start: Date; sleep_end: Date; duration_hours: number | null
    average_hrv_ms: number | null; lowest_heart_rate: number | null; hrv_series: s.OuraSampleSeries | null
    hr_series: s.OuraSampleSeries | null; sleep_phase_30_sec: string | null; bedtime_start: Date | null
  }>(sql`
    SELECT s.id, s.date::text AS date, p.sleep_type, s.sleep_start, s.sleep_end, s.duration_hours, s.average_hrv_ms, s.lowest_heart_rate,
           p.hrv AS hrv_series, p.heart_rate AS hr_series, p.sleep_phase_30_sec, p.bedtime_start
      FROM sleep_sessions s
      JOIN oura_cloud_sleep_periods p ON p.user_id = s.user_id AND p.oura_id = s.oura_id
     WHERE s.user_id = ${userId} AND s.deleted_at IS NULL AND NOT s.manual_entry
       AND s.date IN (${sql.join(dates.map(d => sql`${d}::date`), sql`, `)})
       AND p.sleep_type IN ('long_sleep', 'sleep')`)
  return pickMainSleepRows(rows.rows, tz).map(r => ({
    sleepSessionId: r.id, date: r.date, averageHrvMs: r.average_hrv_ms, lowestHeartRate: r.lowest_heart_rate,
    overnightHrvMs: overnightHrvFromSeries(r.hrv_series),
    overnightRecoveryIndexHours: overnightRecoveryIndexHoursFromSeries(r.hr_series, mainWindowOf(r)),
    sleepShape: sleepShapeFromHypnogram(r.sleep_phase_30_sec, r.bedtime_start),
  }))
}

/**
 * #3374. Stores a wake date's overnight HRV on its main period's row and empties every other row of
 * that date, so a delete, a retype or a revision to no usable series leaves nothing behind. Generic:
 * the caller says which row and which figure. `updated_at` is left alone, as no device holds the column.
 */
export async function setOvernightHrv(
  db: Db, userId: string, date: string, main: { sleepSessionId: string; overnightHrvMs: number | null } | null,
  /** Stores nothing new: the main row keeps a figure that already equals `overnightHrvMs`, every other figure goes. */
  keepOnly = false,
  /** How many rows changed; with `keepOnly`, how many figures were emptied. */
): Promise<number> {
  const ms = sql`${main?.overnightHrvMs ?? null}::double precision`
  const next = sql`CASE WHEN id = ${main?.sleepSessionId ?? null}::uuid ${keepOnly ? sql`AND overnight_hrv_ms = ${ms}` : sql``} THEN ${ms} END`
  const changed = await db.execute(sql`
    UPDATE sleep_sessions SET overnight_hrv_ms = ${next}
     WHERE user_id = ${userId} AND date = ${date}::date AND overnight_hrv_ms IS DISTINCT FROM ${next}`)
  return changed.rowCount ?? 0
}

/**
 * #3374. The `model_versions` key saying a day was scored while a failed fill had left its night
 * without our figure: `'owed'` until a later fill restores it and scores the day again.
 */
export const SLEEP_HRV_OWED_KEY = 'sleep_hrv'

/**
 * #3374. Marks a day owed where its main night holds no figure though its series gives one, and the
 * failed pass took the figure away (`emptied`) or the day has no stored Sleep Score yet. A day scored
 * on the average that the pass left alone stays as it is, as after a fill that worked.
 */
export async function markOvernightHrvOwed(
  db: Db, userId: string, date: string, sleepSessionId: string, emptied: boolean,
): Promise<void> {
  const held = await db.execute<{ ms: number | null }>(sql`
    SELECT overnight_hrv_ms AS ms FROM sleep_sessions WHERE id = ${sleepSessionId}::uuid AND user_id = ${userId} AND deleted_at IS NULL`)
  if (held.rows.length === 0 || held.rows[0].ms != null) return
  if (!emptied && (await getOuraDailyDerived(db, userId, date, date))[0]?.sleepScore != null) return
  await upsertOuraDailyDerived(db, userId, date, { modelVersions: { [SLEEP_HRV_OWED_KEY]: 'owed' } })
}

export async function getOvernightHrvOwedDays(db: Db, userId: string): Promise<string[]> {
  const rows = await db.execute<{ day: string }>(sql`
    SELECT day::text AS day FROM oura_daily_derived
     WHERE user_id = ${userId} AND model_versions->>${SLEEP_HRV_OWED_KEY}::text = 'owed' ORDER BY day`)
  return rows.rows.map(r => r.day)
}

/** #3080. The wake dates of the Oura Cloud sleep rows holding these ids, live or tombstoned. */
export async function getOuraCloudSleepDatesForIds(db: Db, userId: string, ouraIds: string[]): Promise<string[]> {
  if (ouraIds.length === 0) return []
  const rows = await db.selectDistinct({ date: s.sleepSessions.date }).from(s.sleepSessions)
    .where(and(eq(s.sleepSessions.userId, userId), inArray(s.sleepSessions.ouraId, ouraIds)))
  return rows.map(r => r.date)
}

/**
 * #3080. Clears a day's `body_metrics` field when Oura Cloud owns it and the day no longer has a main
 * period with a value for it (a delete, a retype, a revision to null). A value another source wrote
 * is never touched. `updated_at` moves so the delta pull carries the null to the device.
 */
export async function clearOuraCloudBodyField(db: Db, userId: string, date: string, col: 'hrv_ms' | 'resting_heart_rate'): Promise<boolean> {
  const rows = await db.execute(sql`
    UPDATE body_metrics
       SET ${sql.raw(col)} = NULL, source_map = source_map - ${col}::text, updated_at = NOW()
     WHERE user_id = ${userId} AND date = ${date}::date AND source_map->>${col}::text = 'oura_cloud'
       AND ${sql.raw(col)} IS NOT NULL
     RETURNING 1`)
  return rows.rows.length > 0
}

/**
 * #3099. Wake dates in `[from, to]` that hold a TOMBSTONED Oura Cloud NIGHT. The night re-score reads
 * it before a write: a night that appears on a day where Oura deleted one is a delete followed by a
 * re-create (which can revive the same row), a revision, not an arrival.
 *  - Only deleted rows count (#3104 review): a live nap or rest row must not stop a late night from
 *    being an arrival.
 *  - Only a deleted NIGHT counts (#3106 review): a nap Oura deleted, or retyped to `rest` (tombstoned
 *    since #3080), is a tombstone too, and it kept the anchor frozen in the same way. A row counts
 *    when its window is a night window in the user's timezone (`isNightWindow`). The period's stored
 *    type cannot say, because a delete relabels it `deleted`.
 * Ring (`ble:`) and manual rows are not Oura Cloud's and do not count.
 */
export async function listDeletedOuraCloudSleepDates(db: Db, userId: string, from: string, to: string, tz: string): Promise<string[]> {
  const rows = await db.select({
    date: s.sleepSessions.date, sleepStart: s.sleepSessions.sleepStart, sleepEnd: s.sleepSessions.sleepEnd,
    durationHours: s.sleepSessions.durationHours,
  }).from(s.sleepSessions)
    .where(and(
      eq(s.sleepSessions.userId, userId),
      gte(s.sleepSessions.date, from), lte(s.sleepSessions.date, to),
      isNotNull(s.sleepSessions.deletedAt),
      isNotNull(s.sleepSessions.ouraId),
      sql`${s.sleepSessions.ouraId} NOT LIKE 'ble:%'`,
      eq(s.sleepSessions.manualEntry, false),
    ))
  return [...new Set(rows.filter(r => isNightWindow(r, tz)).map(r => r.date))]
}

/**
 * Tombstones the Cloud sleep periods Oura now reports as deleted (#2859). Only rows with that Oura id
 * for this user: never a manual night or a ring (`ble:`) night. `deleted_at` rides the delta pull, so
 * a phone that already holds the night learns it is gone.
 */
export async function tombstoneOuraCloudSleep(
  db: Db, userId: string, ouraIds: string[], opts: { keepPeriodType?: boolean } = {},
): Promise<number> {
  if (ouraIds.length === 0) return 0
  const rows = await db.update(s.sleepSessions)
    .set({ deletedAt: sql`NOW()`, updatedAt: sql`NOW()` })
    .where(and(
      eq(s.sleepSessions.userId, userId),
      inArray(s.sleepSessions.ouraId, ouraIds),
      sql`${s.sleepSessions.ouraId} NOT LIKE 'ble:%'`,
      eq(s.sleepSessions.manualEntry, false),
      isNull(s.sleepSessions.deletedAt),
    ))
    .returning({ id: s.sleepSessions.id })
  // #3080: a period Oura retyped (`rest`) keeps Oura's own type; only a delete relabels it.
  if (opts.keepPeriodType) return rows.length
  // The period's stored detail (#2982) is kept and marked, never deleted: the label says it is gone.
  await db.update(s.ouraCloudSleepPeriods)
    .set({ sleepType: 'deleted', updatedAt: sql`NOW()` })
    .where(and(eq(s.ouraCloudSleepPeriods.userId, userId), inArray(s.ouraCloudSleepPeriods.ouraId, ouraIds)))
  return rows.length
}

/**
 * Oura Cloud workouts (#2859), keyed by Oura's id. A re-sent workout updates its measured fields and
 * keeps `reviewed`. An id held by another user is left alone: the conflict arm is scoped to the
 * caller, so the row count says how many were the caller's. A workout Oura sends again is live, so a
 * tombstone on it is cleared (#3087).
 */
export interface OuraWorkoutUpsertRow {
  id: string
  day: string
  activity: string
  startDatetime: Date
  endDatetime: Date
  calories: number | null
  distanceM: number | null
  intensity: string | null
  source: string | null
  label: string | null
}

export async function upsertOuraWorkouts(db: Db, userId: string, rows: OuraWorkoutUpsertRow[]): Promise<number> {
  if (rows.length === 0) return 0
  const values = collapseOnConflict(rows.map(r => ({ ...r, userId })), r => r.id)
  const written = await db.insert(s.ouraWorkouts).values(values)
    .onConflictDoUpdate({
      target: s.ouraWorkouts.id,
      set: {
        day: sql`excluded.day`, activity: sql`excluded.activity`,
        startDatetime: sql`excluded.start_datetime`, endDatetime: sql`excluded.end_datetime`,
        calories: sql`excluded.calories`, distanceM: sql`excluded.distance_m`,
        intensity: sql`excluded.intensity`, source: sql`excluded.source`, label: sql`excluded.label`,
        deletedAt: sql`NULL`,
      },
      setWhere: sql`${s.ouraWorkouts.userId} = excluded.user_id`,
    })
    .returning({ id: s.ouraWorkouts.id })
  return written.length
}

/**
 * #3087: tombstones workouts the user deleted in the Oura app (a `workout` delete event). The row is
 * kept and marked, never deleted; `getOuraWorkouts` leaves it out. Only this user's rows. Returns the
 * rows newly tombstoned.
 */
export async function tombstoneOuraWorkouts(db: Db, userId: string, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0
  const rows = await db.update(s.ouraWorkouts)
    .set({ deletedAt: sql`NOW()` })
    .where(and(eq(s.ouraWorkouts.userId, userId), inArray(s.ouraWorkouts.id, ids), isNull(s.ouraWorkouts.deletedAt)))
    .returning({ id: s.ouraWorkouts.id })
  return rows.length
}

/**
 * #3087: tombstones this user's workouts on `from`..`to` (Oura's `day`) that are not in `keepIds`,
 * the full list Oura just returned for those days. The catch-up for a missed delete event: the
 * caller passes only days it read completely. With `dryRun` it writes nothing and returns how many
 * rows it would tombstone (#3389).
 */
export async function tombstoneOuraWorkoutsAbsent(
  db: Db, userId: string, range: { from: string; to: string; keepIds: string[]; dryRun?: boolean; readStartedAt?: Date },
): Promise<number> {
  const conditions = [
    eq(s.ouraWorkouts.userId, userId),
    gte(s.ouraWorkouts.day, range.from), lte(s.ouraWorkouts.day, range.to),
    isNull(s.ouraWorkouts.deletedAt),
  ]
  // #4313: a row written after the list was read is not in `keepIds` only because the read was
  // earlier. `oura_workouts` has no `updated_at` (no migration in this change), so `created_at` stands
  // in: it covers a workout a webhook INSERTED mid-run, not one it revived, which is tracked in a
  // follow-up issue that adds the column.
  if (range.readStartedAt) conditions.push(lt(s.ouraWorkouts.createdAt, range.readStartedAt))
  if (range.keepIds.length > 0) conditions.push(sql`${s.ouraWorkouts.id} NOT IN (${sql.join(range.keepIds.map(id => sql`${id}`), sql`, `)})`)
  if (range.dryRun) {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(s.ouraWorkouts).where(and(...conditions))
    return row?.n ?? 0
  }
  const rows = await db.update(s.ouraWorkouts)
    .set({ deletedAt: sql`NOW()` })
    .where(and(...conditions))
    .returning({ id: s.ouraWorkouts.id })
  return rows.length
}

// ── #2982: what Oura Cloud sends, as Oura sent it ─────────────────────────────────────────────
// Each table holds Oura's values only, so a write replaces what Oura sent before; nothing here
// merges with, or ranks against, another source. Mostly storage for #2860's later batches, but
// three columns are read now: `oura_cloud_sleep_periods.sleep_type` (night composition, #3057) and
// `oura_cloud_daily.readiness_contributors` (#2984) and `met` (#2985).

/** One `oura_cloud_sleep_periods` row: a sleep period exactly as Oura last sent it. */
export interface OuraCloudSleepPeriodRow {
  ouraId: string
  day: string
  bedtimeStart: Date
  bedtimeEnd: Date
  sleepType: string | null
  heartRate: s.OuraSampleSeries | null
  hrv: s.OuraSampleSeries | null
  sleepPhase30Sec: string | null
  movement30Sec: string | null
  sleepAlgorithmVersion: string | null
  lowBatteryAlert: boolean | null
  sleepAnalysisReason: string | null
  period: number | null
  ringId: string | null
}

/**
 * #3060: a period whose type changed bumps its night's `sleep_sessions.updated_at`, so the delta pull
 * re-sends the row and the device seed gets the type the server's card already uses. The type lives
 * only on this table, so a period written without its sleep row (the sleep upsert bumps the row on
 * its own) would otherwise never reach a device with a changed type. Same type, no bump.
 *
 * The retype and its bump are one statement (#3148 review). Read-then-write let two writers of one
 * period interleave so that the stored type changed with no bump after it, leaving a device on the
 * old type: the per-user lock does not cover a caller without the re-score, and after its wait it
 * lets the work run anyway. Here the upsert never changes a stored type; the retype is an
 * `UPDATE … WHERE sleep_type IS DISTINCT FROM` that bumps the nights it changed, so whichever writer
 * sets the final type is the one that bumps. A new period is inserted untyped and typed by the same
 * statement, inside one short transaction, so no reader ever sees it untyped.
 */
export async function upsertOuraCloudSleepPeriods(db: Db, userId: string, rows: OuraCloudSleepPeriodRow[]): Promise<number> {
  if (rows.length === 0) return 0
  const values = collapseOnConflict(rows.map(r => ({ ...r, userId })), r => r.ouraId)
  const t = s.ouraCloudSleepPeriods
  await db.transaction(async tx => {
    await lockAccountRow(tx as never, userId) // #5124
    await tx.insert(t).values(values.map(v => ({ ...v, sleepType: null })))
      .onConflictDoUpdate({
        target: [t.userId, t.ouraId],
        set: {
          day: sql`excluded.day`, bedtimeStart: sql`excluded.bedtime_start`, bedtimeEnd: sql`excluded.bedtime_end`,
          heartRate: sql`excluded.heart_rate`, hrv: sql`excluded.hrv`,
          sleepPhase30Sec: sql`excluded.sleep_phase_30_sec`, movement30Sec: sql`excluded.movement_30_sec`,
          sleepAlgorithmVersion: sql`excluded.sleep_algorithm_version`, lowBatteryAlert: sql`excluded.low_battery_alert`,
          sleepAnalysisReason: sql`excluded.sleep_analysis_reason`, period: sql`excluded.period`, ringId: sql`excluded.ring_id`,
          updatedAt: sql`now()`,
        },
      })
    const incoming = sql.join(values.map(v => sql`(${v.ouraId}::text, ${v.sleepType}::text)`), sql`, `)
    await tx.execute(sql`
      WITH incoming (oura_id, sleep_type) AS (VALUES ${incoming}),
      retyped AS (
        UPDATE oura_cloud_sleep_periods p SET sleep_type = i.sleep_type
          FROM incoming i
         WHERE p.user_id = ${userId} AND p.oura_id = i.oura_id AND p.sleep_type IS DISTINCT FROM i.sleep_type
        RETURNING p.oura_id
      )
      UPDATE sleep_sessions SET updated_at = now()
       WHERE user_id = ${userId} AND oura_id IN (SELECT oura_id FROM retyped)`)
  })
  return values.length
}

/**
 * One `oura_cloud_daily` row. Only the fields some document of that day provided are present: the
 * readiness, sleep, activity and stress documents arrive as separate webhook events, so a write sets
 * the fields it has and leaves the others as stored.
 */
export interface OuraCloudDailyRow {
  date: string
  met?: s.OuraSampleSeries | null
  class5Min?: string | null
  inactivityAlerts?: number | null
  sedentaryMetMinutes?: number | null
  targetCalories?: number | null
  targetMeters?: number | null
  metersToTarget?: number | null
  readinessContributors?: Record<string, number | null> | null
  sleepContributors?: Record<string, number | null> | null
  activityContributors?: Record<string, number | null> | null
  daySummary?: string | null
}

const CLOUD_DAILY_COLUMNS = {
  met: 'met', class5Min: 'class_5_min', inactivityAlerts: 'inactivity_alerts',
  sedentaryMetMinutes: 'sedentary_met_minutes', targetCalories: 'target_calories', targetMeters: 'target_meters',
  metersToTarget: 'meters_to_target', readinessContributors: 'readiness_contributors',
  sleepContributors: 'sleep_contributors', activityContributors: 'activity_contributors', daySummary: 'day_summary',
} as const satisfies Record<Exclude<keyof OuraCloudDailyRow, 'date'>, string>

export async function upsertOuraCloudDaily(db: Db, userId: string, rows: OuraCloudDailyRow[]): Promise<number> {
  // One insert per set of present fields: the conflict arm may only overwrite what this write carries.
  const groups = new Map<string, OuraCloudDailyRow[]>()
  for (const r of rows) {
    const present = (Object.keys(CLOUD_DAILY_COLUMNS) as (keyof typeof CLOUD_DAILY_COLUMNS)[]).filter(k => r[k] !== undefined)
    if (present.length === 0) continue
    const key = present.join(',')
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  let written = 0
  for (const [key, group] of groups) {
    const fields = key.split(',') as (keyof typeof CLOUD_DAILY_COLUMNS)[]
    const values = collapseOnConflict(group.map(r => ({ ...r, userId })), r => r.date)
    // #3079: `updated_at` moves only when a written value differs, so it says when Oura last CHANGED
    // the row. The daily reconciliation re-reads the same days every day, and the training-stress
    // re-check reads this stamp to decide whether a finished day's MET changed after its verdict.
    const cols = fields.map(f => CLOUD_DAILY_COLUMNS[f])
    const stored = cols.map(c => `oura_cloud_daily.${c}`).join(', ')
    const incoming = cols.map(c => `excluded.${c}`).join(', ')
    const set: Record<string, SQL> = {
      updatedAt: sql.raw(`CASE WHEN ROW(${stored}) IS DISTINCT FROM ROW(${incoming}) THEN now() ELSE oura_cloud_daily.updated_at END`),
    }
    for (const f of fields) set[f] = sql.raw(`excluded.${CLOUD_DAILY_COLUMNS[f]}`)
    await db.insert(s.ouraCloudDaily).values(values)
      .onConflictDoUpdate({ target: [s.ouraCloudDaily.userId, s.ouraCloudDaily.date], set })
    written += values.length
  }
  return written
}

/**
 * #2985: Oura's per-minute MET series and 5-minute activity class for the days in `[from, to]`, as
 * stored. Oura's activity day starts at 4 a.m. local, so a local-midnight window needs the day
 * before it too; `perMinuteMovementGrid` places every item by its own timestamp.
 */
export async function getOuraCloudActivitySeries(db: Db, userId: string, from: string, to: string): Promise<OuraCloudActivitySeries[]> {
  const t = s.ouraCloudDaily
  return db.select({ date: t.date, met: t.met, class5Min: t.class5Min }).from(t)
    .where(and(eq(t.userId, userId), gte(t.date, from), lte(t.date, to)))
    .orderBy(asc(t.date))
}

export interface OuraCloudActivitySeries { date: string; met: s.OuraSampleSeries | null; class5Min: string | null }

/**
 * #3079: when each day's `oura_cloud_daily` row last changed, for days that carry MET. The
 * training-stress re-check reads it to re-evaluate a finished day once more when Oura's MET for it
 * lands or changes after its verdict.
 *
 * `updated_at` moves when ANY written column of the row changes, not only `met`: a revised readiness
 * contributor or day summary counts too. That over-triggers a re-evaluation now and then, which is
 * bounded (the look-back is 7 days, and each re-evaluation stamps a later time) and harmless (the
 * verdict is recomputed from the same inputs), so it does not earn a MET-only column.
 */
export async function getOuraCloudMetChangedAt(db: Db, userId: string, from: string, to: string): Promise<{ date: string; changedAt: Date }[]> {
  const t = s.ouraCloudDaily
  return db.select({ date: t.date, changedAt: t.updatedAt }).from(t)
    .where(and(eq(t.userId, userId), gte(t.date, from), lte(t.date, to), isNotNull(t.met)))
    .orderBy(asc(t.date))
}

/** One `oura_sessions` row: a session exactly as Oura last sent it. */
export interface OuraSessionRow {
  ouraId: string
  day: string
  sessionType: string | null
  startDatetime: Date
  endDatetime: Date
  mood: string | null
  heartRate: s.OuraSampleSeries | null
  heartRateVariability: s.OuraSampleSeries | null
  motionCount: s.OuraSampleSeries | null
}

/** The user's Oura sessions (meditation, breathing, nap, rest …) on local days `[fromDay, toDay]`, by
 *  Oura's own `day`, oldest first (#3077: the timeline's source now that `oura_tags` has no writer).
 *  A session deleted in the Oura app is tombstoned, and left out (#3153). */
export async function listOuraSessions(db: Db, userId: string, fromDay: string, toDay: string) {
  return db.select({
    ouraId: s.ouraSessions.ouraId, sessionType: s.ouraSessions.sessionType, mood: s.ouraSessions.mood,
    startDatetime: s.ouraSessions.startDatetime, endDatetime: s.ouraSessions.endDatetime,
  })
    .from(s.ouraSessions)
    .where(and(
      eq(s.ouraSessions.userId, userId), gte(s.ouraSessions.day, fromDay), lte(s.ouraSessions.day, toDay),
      isNull(s.ouraSessions.deletedAt),
    ))
    .orderBy(asc(s.ouraSessions.startDatetime))
}

export async function upsertOuraSessions(db: Db, userId: string, rows: OuraSessionRow[]): Promise<number> {
  if (rows.length === 0) return 0
  const values = collapseOnConflict(rows.map(r => ({ ...r, userId })), r => r.ouraId)
  const t = s.ouraSessions
  await db.insert(t).values(values)
    .onConflictDoUpdate({
      target: [t.userId, t.ouraId],
      set: {
        day: sql`excluded.day`, sessionType: sql`excluded.session_type`,
        startDatetime: sql`excluded.start_datetime`, endDatetime: sql`excluded.end_datetime`, mood: sql`excluded.mood`,
        heartRate: sql`excluded.heart_rate`, heartRateVariability: sql`excluded.heart_rate_variability`,
        motionCount: sql`excluded.motion_count`, updatedAt: sql`now()`,
        // #3153: a session Oura sends again is live again, as a re-sent workout is (#3087).
        deletedAt: sql`NULL`,
      },
    })
  return values.length
}

/**
 * #3153: tombstones sessions the user deleted in the Oura app (a `session` delete event). The row is
 * kept and marked, never deleted; `listOuraSessions` leaves it out. Only this user's rows. Moves
 * `updated_at`, so anything pulling by it sees the change. Returns the rows newly tombstoned.
 */
export async function tombstoneOuraSessions(db: Db, userId: string, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0
  const t = s.ouraSessions
  const rows = await db.update(t)
    .set({ deletedAt: sql`NOW()`, updatedAt: sql`NOW()` })
    .where(and(eq(t.userId, userId), inArray(t.ouraId, ids), isNull(t.deletedAt)))
    .returning({ ouraId: t.ouraId })
  return rows.length
}

/**
 * #3153: tombstones this user's sessions on `from`..`to` (Oura's `day`) that are not in `keepIds`,
 * the full list Oura just returned for those days: the catch-up for a missed delete event, the
 * same sweep as `tombstoneOuraWorkoutsAbsent`. The caller passes only days it read completely. With
 * `dryRun` it writes nothing and returns how many rows it would tombstone (#3389).
 */
export async function tombstoneOuraSessionsAbsent(
  db: Db, userId: string, range: { from: string; to: string; keepIds: string[]; dryRun?: boolean; readStartedAt?: Date },
): Promise<number> {
  const t = s.ouraSessions
  const conditions = [eq(t.userId, userId), gte(t.day, range.from), lte(t.day, range.to), isNull(t.deletedAt)]
  // #4313: a row a webhook wrote or revived after the list was read stays; the next reconcile decides it.
  if (range.readStartedAt) conditions.push(lt(t.updatedAt, range.readStartedAt))
  if (range.keepIds.length > 0) conditions.push(sql`${t.ouraId} NOT IN (${sql.join(range.keepIds.map(id => sql`${id}`), sql`, `)})`)
  if (range.dryRun) {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(t).where(and(...conditions))
    return row?.n ?? 0
  }
  const rows = await db.update(t)
    .set({ deletedAt: sql`NOW()`, updatedAt: sql`NOW()` })
    .where(and(...conditions))
    .returning({ ouraId: t.ouraId })
  return rows.length
}

/**
 * Issue 2546. Before the rollup upserts its nights, move each `ble:` id to the start it now has.
 *
 * `oura_id` is unique per user and the rollup derives it from the ring's counter (`ble:<startDs>`),
 * while `sleep_start` comes from the clock anchor, which can drift between drains. So the same night
 * can come back with the same `oura_id` at a slightly different `sleep_start`. The old hard delete
 * freed the id; a tombstone keeps holding it, and the insert would fail on
 * `sleep_sessions_user_oura_id_key`. So the row holding the id is moved to the new start (same row,
 * same id, and the upsert then replaces it). If another row already sits at the new start, the
 * holder is retired instead: tombstoned, with its `oura_id` cleared so the night's id can move.
 * Never touches a manual night.
 */
export async function reseatBleSleepOuraIds(db: Db, userId: string, rows: OuraSleepUpsertRow[]): Promise<void> {
  for (const r of rows) {
    if (!r.ouraId?.startsWith('ble:')) continue
    const start = r.sleepStart.toISOString()
    await db.execute(sql`
      UPDATE sleep_sessions h
         SET sleep_start = CASE WHEN taken.id IS NULL THEN ${start}::timestamptz ELSE h.sleep_start END,
             oura_id     = CASE WHEN taken.id IS NULL THEN h.oura_id ELSE NULL END,
             deleted_at  = CASE WHEN taken.id IS NULL THEN h.deleted_at ELSE COALESCE(h.deleted_at, NOW()) END,
             updated_at  = NOW()
        FROM (SELECT 1) one
        LEFT JOIN sleep_sessions taken ON taken.user_id = ${userId} AND taken.sleep_start = ${start}::timestamptz
       WHERE h.user_id = ${userId} AND h.oura_id = ${r.ouraId} AND NOT h.manual_entry
         AND h.sleep_start <> ${start}::timestamptz`)
  }
}

/**
 * #2998. The ring nights a rollup pass must not write: dated on or after the user's switch to the
 * Oura API and overlapping a live night Oura sent (`duration_hours` sourced `oura_cloud`). That night
 * took over from the ring's partial one (`upsertOuraCloudSleep`), and the rollup's upsert revives a
 * tombstoned row at the same start, so without this a Redecode of the last frames would put the
 * partial night back beside Oura's. With no switch, every row is kept.
 */
export async function dropBleNightsOuraCloudHolds(
  db: Db, userId: string, rows: OuraSleepUpsertRow[],
): Promise<OuraSleepUpsertRow[]> {
  if (rows.length === 0) return rows
  const switchDay = await getOuraCloudSwitchDay(db, userId)
  if (!switchDay) return rows
  const kept: OuraSleepUpsertRow[] = []
  for (const r of rows) {
    if (beforeSourceSwitch(r.date, switchDay)) { kept.push(r); continue }
    const held = await db.execute(sql`
      SELECT 1 FROM sleep_sessions o
       WHERE o.user_id = ${userId} AND o.deleted_at IS NULL AND NOT o.manual_entry
         AND o.source_map->>'duration_hours' = 'oura_cloud'
         AND o.sleep_start < ${r.sleepEnd.toISOString()}::timestamptz AND o.sleep_end > ${r.sleepStart.toISOString()}::timestamptz
       LIMIT 1`)
    if (held.rows.length === 0) kept.push(r)
  }
  return kept
}

/**
 * Issue 2546. Tombstone the ring rollup's own nights on `dates` that this pass did not reproduce
 * (their `sleep_start` is not in `keepStarts`). Never touches a manual night or another source's
 * row, and never re-stamps a row that is already tombstoned, so an unchanged re-roll writes nothing
 * here. `deleted_at` rides the delta pull, which is how a device that already holds the night
 * learns it is gone (docs/rules/offline-first-and-storage.md).
 */
export async function tombstoneBleSleepNightsExcept(
  db: Db, userId: string, dates: string[], keepStarts: Date[],
): Promise<number> {
  if (dates.length === 0) return 0
  const keep = keepStarts.map(d => sql`${d.toISOString()}::timestamptz`)
  const rows = await db.update(s.sleepSessions)
    .set({ deletedAt: sql`NOW()`, updatedAt: sql`NOW()` })
    .where(and(
      eq(s.sleepSessions.userId, userId),
      sql`${s.sleepSessions.ouraId} LIKE 'ble:%'`,
      eq(s.sleepSessions.manualEntry, false),
      isNull(s.sleepSessions.deletedAt),
      inArray(s.sleepSessions.date, dates),
      ...(keep.length > 0 ? [sql`${s.sleepSessions.sleepStart} NOT IN (${sql.join(keep, sql`, `)})`] : []),
    ))
    .returning({ id: s.sleepSessions.id })
  return rows.length
}

// ── Heart Rate ─────────────────────────────────────────────────────────────────

/**
 * How long the raw heart-rate series is kept. Two mesocycles of workout HR detail; derived
 * per-session stats live in `exercise_logs`/`set_logs` and are unaffected by pruning it.
 *
 * **Exported, and written once.** The number lived in two places — the prune's SQL literal below and
 * `ZONE_HR_RETENTION_DAYS` further down, which exists precisely *because* of the prune. A retention
 * window is a boundary tests place fixtures against, and an invisible one is a fixture that expires:
 * `batch-upsert-duplicate-collapse.test.ts` hardcoded a date that crossed this horizon on
 * 2026-08-29 and took `main` red, because the unawaited prune below deleted the rows it had just
 * written. That test now derives its fixtures from this constant.
 */
export { HR_RETENTION_DAYS }

// Throttled retention prune — fires at most once per 24h, fire-and-forget.
let lastHeartrateStorePrune = 0
const HR_PRUNE_THROTTLE_MS = 24 * 60 * 60 * 1000

export async function upsertOuraHeartrate(db: Db, userId: string, rows: { timestamp: Date; bpm: number; source: string | null }[]) {
  // B1 (Phase-2 durability): DO UPDATE, not DO NOTHING — a re-decoded/corrected bpm at an
  // existing (user, timestamp) must reach the backup, else the Track-B sync never sees the
  // fix (review R1/B1-a). Bump `updated_at` ONLY when bpm/source actually changed (setWhere),
  // so an idempotent re-roll of unchanged points does not churn the timeseries sync.
  await writeHeartrateRows(db, userId, rows, sql`${s.ouraHeartrate.bpm} IS DISTINCT FROM excluded.bpm OR ${s.ouraHeartrate.source} IS DISTINCT FROM excluded.source`)
}

/**
 * Health Connect's (or Apple Health's) intraday heart-rate series into the shared HR table (#2168).
 *
 * The rows are kept whatever else covers the same minutes — which source a score reads is decided
 * at read time by `mergeHrSources`, so a ring or strap user's scores do not move, and the losing
 * rows are still there if the ranking changes (ingest architecture D2).
 *
 * The one place a row cannot be kept is an exact timestamp collision, because `(user_id,
 * timestamp)` is unique. There the device row stays: this write may replace an aggregator row and
 * never a device one. The device writers keep their plain overwrite, so a ring or strap row
 * arriving later takes the slot back — the same answer from either order.
 *
 * Also drops the cached zone-minute days from the earliest sample on, because a past day cached
 * before this data arrived would otherwise keep the old split for good (the rollup does the same
 * after rewriting its window).
 */
export async function upsertAggregatorHeartrate(
  db: Db, userId: string, rows: { timestamp: Date; bpm: number }[], source: HealthSource, tz: string,
): Promise<void> {
  if (!isAggregatorHrSource(source)) throw new Error(`upsertAggregatorHeartrate: '${source}' is not an aggregator source`)
  if (rows.length === 0) return
  const aggregators = sql.join(AGGREGATOR_HR_SOURCES.map(a => sql`${a}`), sql`, `)
  await writeHeartrateRows(
    db, userId, rows.map(r => ({ ...r, source })),
    sql`${s.ouraHeartrate.source} IN (${aggregators}) AND (${s.ouraHeartrate.bpm} IS DISTINCT FROM excluded.bpm OR ${s.ouraHeartrate.source} IS DISTINCT FROM excluded.source)`,
  )
  const earliest = rows.reduce((min, r) => Math.min(min, r.timestamp.getTime()), Infinity)
  await deleteZoneMinutesFrom(db, userId, formatInTimeZone(new Date(earliest), tz, 'yyyy-MM-dd'), tz)
}

/**
 * Oura Cloud's heart-rate series into the shared HR table (#2859), source `oura_cloud`, with Oura's
 * label for each sample (`awake`, `rest`, `sleep` …) in `context` (#2982).
 *
 * The ladder already ranks the ring's own BLE rows above the Cloud feed (`source-rank.ts`), and this
 * write keeps to it rather than leaving the choice to read time: a Cloud point within
 * `AGGREGATOR_COVER_MS` of a ring or strap row is not written, because both would be read as device
 * rows and the same minutes would count twice. Choosing between the two per field is #2860.
 * At an exact timestamp collision only a Cloud or aggregator row is replaced, never a device one.
 * Returns how many points were offered to the insert (after the cover filter), and which of them
 * were actually inserted or changed: a re-read of stored points changes nothing (#3078).
 */
export async function upsertOuraCloudHeartrate(
  db: Db, userId: string, rows: { timestamp: Date; bpm: number; context?: string | null }[], tz: string,
): Promise<OuraCloudHeartrateWrite> {
  const none: OuraCloudHeartrateWrite = { offered: 0, changed: 0, changedFrom: null, changedTo: null }
  if (rows.length === 0) return none
  const times = rows.map(r => r.timestamp.getTime())
  const from = new Date(Math.min(...times) - AGGREGATOR_COVER_MS)
  const to = new Date(Math.max(...times) + AGGREGATOR_COVER_MS)
  const notDevice = sql.join([...AGGREGATOR_HR_SOURCES, 'oura_cloud'].map(a => sql`${a}`), sql`, `)
  const device = await db.select({ timestamp: s.ouraHeartrate.timestamp }).from(s.ouraHeartrate)
    .where(and(
      eq(s.ouraHeartrate.userId, userId),
      gte(s.ouraHeartrate.timestamp, from),
      lte(s.ouraHeartrate.timestamp, to),
      sql`(${s.ouraHeartrate.source} IS NULL OR ${s.ouraHeartrate.source} NOT IN (${notDevice}))`,
    ))
  const deviceTimes = device.map(d => d.timestamp.getTime()).sort((a, b) => a - b)
  const covered = (t: number) => {
    let lo = 0
    let hi = deviceTimes.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (deviceTimes[mid] < t - AGGREGATOR_COVER_MS) lo = mid + 1
      else hi = mid
    }
    return lo < deviceTimes.length && deviceTimes[lo] <= t + AGGREGATOR_COVER_MS
  }
  const kept = rows.filter(r => !covered(r.timestamp.getTime()))
  if (kept.length === 0) return none
  const changed = await writeHeartrateRows(
    db, userId, kept.map(r => ({ ...r, source: 'oura_cloud' })),
    // `context` too, so a point stored before #2982 gets its label when Oura's series is read again.
    sql`${s.ouraHeartrate.source} IN (${notDevice}) AND (${s.ouraHeartrate.bpm} IS DISTINCT FROM excluded.bpm OR ${s.ouraHeartrate.source} IS DISTINCT FROM excluded.source OR ${s.ouraHeartrate.context} IS DISTINCT FROM excluded.context)`,
  )
  if (changed.length === 0) return { ...none, offered: kept.length }
  let earliest = Infinity
  let latest = -Infinity
  for (const t of changed) { earliest = Math.min(earliest, t.getTime()); latest = Math.max(latest, t.getTime()) }
  await deleteZoneMinutesFrom(db, userId, formatInTimeZone(new Date(earliest), tz, 'yyyy-MM-dd'), tz)
  return { offered: kept.length, changed: changed.length, changedFrom: new Date(earliest), changedTo: new Date(latest) }
}

/**
 * The newest `oura_cloud` heart-rate point at or after `since` (#2895 review, item 3): where the next
 * Cloud heart-rate read starts. Bounded by `since` so the backward walk of the (user_id, timestamp)
 * key stays short while the ring's own rows still dominate the table.
 */
export async function getLatestOuraCloudHeartrateAt(db: Db, userId: string, since: Date): Promise<Date | null> {
  const [row] = await db.select({ timestamp: s.ouraHeartrate.timestamp }).from(s.ouraHeartrate)
    .where(and(
      eq(s.ouraHeartrate.userId, userId),
      gte(s.ouraHeartrate.timestamp, since),
      eq(s.ouraHeartrate.source, 'oura_cloud'),
    ))
    .orderBy(desc(s.ouraHeartrate.timestamp))
    .limit(1)
  return row?.timestamp ?? null
}

/** The `source` of a battery row read from Oura Cloud's `ring_battery_level` (#3069). A Bluetooth poll has none. */
export const OURA_CLOUD_BATTERY_SOURCE = 'oura_cloud'

/** The newest `oura_cloud` battery reading at or after `since`; where the next read starts. */
export async function getLatestOuraCloudBatteryAt(db: Db, userId: string, since: Date): Promise<Date | null> {
  const [row] = await db.select({ measuredAt: s.ouraBleBatteryPoll.measuredAt }).from(s.ouraBleBatteryPoll)
    .where(and(
      eq(s.ouraBleBatteryPoll.userId, userId),
      gte(s.ouraBleBatteryPoll.measuredAt, since),
      eq(s.ouraBleBatteryPoll.source, OURA_CLOUD_BATTERY_SOURCE),
    ))
    .orderBy(desc(s.ouraBleBatteryPoll.measuredAt))
    .limit(1)
  return row?.measuredAt ?? null
}

/**
 * Stores Oura Cloud battery readings beside the Bluetooth polls. The table has no unique key on the
 * reading, so a re-read is made idempotent here: a reading whose instant is already stored for this
 * user as `oura_cloud` is skipped. Returns the rows inserted.
 *
 * The check and the insert run in one transaction under a per-user advisory lock. Without it two
 * catch-ups started together (a webhook and a connect backfill, or two events a second apart on
 * different instances) each read "nothing stored" and both inserted the same instants. A unique
 * index would be the stronger fix but is a migration; the lock needs none.
 */
export async function insertOuraCloudBatteryReadings(
  db: Db, userId: string, readings: { measuredAt: Date; percent: number; charging: boolean | null }[],
): Promise<number> {
  if (readings.length === 0) return 0
  const times = readings.map(r => r.measuredAt.getTime())
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`oura-cloud-battery:${userId}`}, 0))`)
    const have = await tx.select({ measuredAt: s.ouraBleBatteryPoll.measuredAt }).from(s.ouraBleBatteryPoll)
      .where(and(
        eq(s.ouraBleBatteryPoll.userId, userId),
        eq(s.ouraBleBatteryPoll.source, OURA_CLOUD_BATTERY_SOURCE),
        gte(s.ouraBleBatteryPoll.measuredAt, new Date(Math.min(...times))),
        lte(s.ouraBleBatteryPoll.measuredAt, new Date(Math.max(...times))),
      ))
    const stored = new Set(have.map(r => r.measuredAt.getTime()))
    const seen = new Set<number>()
    const fresh = readings.filter(r => {
      const t = r.measuredAt.getTime()
      if (stored.has(t) || seen.has(t)) return false
      seen.add(t)
      return true
    })
    for (let i = 0; i < fresh.length; i += 1000) {
      await tx.insert(s.ouraBleBatteryPoll).values(fresh.slice(i, i + 1000).map(r => ({
        userId, measuredAt: r.measuredAt, percent: r.percent, charging: r.charging, source: OURA_CLOUD_BATTERY_SOURCE,
      })))
    }
    return fresh.length
  }).then(n => {
    // #3793 ③: after the commit. These readings can be older than the kept part's edge.
    if (n > 0) ringBatteryMemo.drop(userId)
    return n
  })
}

/** The last stretch of the battery read that keeps every reading; older than this is one per hour. */
export const RING_BATTERY_DETAIL_MS = 2 * 86_400_000

/**
 * Battery readings in a window, Bluetooth and Oura Cloud together, oldest first, at a bounded size.
 *
 * The table holds a reading every few minutes (Bluetooth polls every 5 min while connected, Oura
 * Cloud more sparsely) and the chart reads 120 days on each foreground, which unbounded is tens of
 * thousands of rows. So the last `RING_BATTERY_DETAIL_MS` (2 days) come back in full, and anything
 * older as one reading per UTC hour: the last level of the hour, reported as charging if any reading
 * in that hour was. Detail is measured back from `to`, not from the clock, so a caller choosing its
 * window gets a deterministic cut.
 *
 * The hourly part also keeps every row that marks a charge: a row reported as charging, a row whose
 * level rose from the one before, and the row before a rise. The summary infers a charge session from
 * the first reading before a rise to the last rise, so "last of the hour" alone pushed both ends
 * outward (a 45-minute charge read as ~90). The charge time is therefore exact in the hourly part
 * too; the cost is a few dozen extra rows per charge, and the drain maths (neighbours up to 8 h
 * apart, falls only) is unaffected by finer neighbours. This was chosen over sending only a summary
 * because the series, the client's own maths and the preview all read the same readings.
 */
export async function getRingBatteryReadings(
  db: Db, userId: string, from: Date, to: Date,
): Promise<Array<{ tsMs: number; percent: number; charging: boolean | null }>> {
  const detailFrom = new Date(to.getTime() - RING_BATTERY_DETAIL_MS)
  if (!userReadMemosEnabled()) return readRingBattery(db, userId, sql`${from.toISOString()}::timestamptz`, to, detailFrom, {})
  // #3793 ③: 120 days were rebuilt on every call (321 calls, about 3,100 rows each); only the last
  // two can change. The part before `cut`, a UTC hour at or before the detail cut, is kept per user
  // for the window's start (the local day); each call reads the rest live.
  //
  // **Why the split is exact.** Whether a row is returned depends on its hour (`rn`, `hour_charging`),
  // its two neighbours (`prev_percent`, `next_percent`) and whether it is in the detail part. `cut`
  // is an hour boundary, so no hour spans it. A kept row is before every later call's detail cut
  // too, because `to` only moves forward. Its neighbours: the live query also reads the one row
  // before `cut`, so the first live row sees its real predecessor; and the last kept row's successor
  // is `firstAfterCutMs`, which only a write before it can change. Bluetooth polls are stamped
  // `now()`, after it; Oura Cloud's readings can be older, so their insert drops the entry. With no
  // row after `cut` yet, the successor is unknown and nothing is kept.
  const kept = await ringBatteryMemo.get(userId, String(from.getTime()), async () => {
    const cutMs = Math.floor(detailFrom.getTime() / 3_600_000) * 3_600_000
    const cut = new Date(cutMs)
    const [older, [after]] = await Promise.all([
      readRingBattery(db, userId, sql`${from.toISOString()}::timestamptz`, to, detailFrom, { before: cut }),
      db.select({ at: sql<string | null>`min(${s.ouraBleBatteryPoll.measuredAt})` }).from(s.ouraBleBatteryPoll)
        .where(and(eq(s.ouraBleBatteryPoll.userId, userId), gte(s.ouraBleBatteryPoll.measuredAt, cut), lte(s.ouraBleBatteryPoll.measuredAt, to))),
    ])
    return { cutMs, filledToMs: to.getTime(), firstAfterCutMs: after?.at == null ? null : new Date(after.at).getTime(), older }
  })
  if (kept.firstAfterCutMs == null || kept.cutMs > detailFrom.getTime() || kept.filledToMs > to.getTime()) {
    ringBatteryMemo.drop(userId)
    return readRingBattery(db, userId, sql`${from.toISOString()}::timestamptz`, to, detailFrom, {})
  }
  const cut = new Date(kept.cutMs)
  const live = await readRingBattery(db, userId, sql`COALESCE((
      SELECT max(p.measured_at) FROM oura_ble_battery_poll p
       WHERE p.user_id = ${userId} AND p.measured_at >= ${from.toISOString()}::timestamptz
         AND p.measured_at < ${cut.toISOString()}::timestamptz
    ), ${cut.toISOString()}::timestamptz)`, to, detailFrom, { atOrAfter: cut })
  return [...kept.older, ...live]
}

type RingBatteryRow = { tsMs: number; percent: number; charging: boolean | null }

/** #3793 ③: per user, keyed on the window's start (a local midnight); dropped by an Oura Cloud
 *  battery insert or an account erase, else at 6 hours. 16 users of about 3,000 rows each. */
const ringBatteryMemo = createUserReadMemo<{ cutMs: number; filledToMs: number; firstAfterCutMs: number | null; older: RingBatteryRow[] }>(
  'ring-battery-older', { maxEntries: 16, maxAgeMs: 6 * 3_600_000 })

/** The battery query. Rows from `windowFrom` to `to` decide each other; `out` limits which are returned. */
async function readRingBattery(
  db: Db, userId: string, windowFrom: SQL, to: Date, detailFrom: Date, out: { before?: Date; atOrAfter?: Date },
): Promise<RingBatteryRow[]> {
  // The hour bucket is pinned to UTC so a session timezone with a half-hour offset cannot shift it.
  const { rows } = await db.execute<{ measured_at: Date; percent: number; charging: boolean | null }>(sql`
    SELECT measured_at, percent, charging FROM (
    SELECT measured_at, percent,
           CASE WHEN rn = 1 THEN hour_charging ELSE charging END AS charging
      FROM (
        SELECT measured_at, percent, charging, prev_percent, next_percent,
               bool_or(charging) OVER (PARTITION BY hr) AS hour_charging,
               row_number() OVER (PARTITION BY hr ORDER BY measured_at DESC) AS rn
          FROM (
            SELECT measured_at, percent, charging,
                   date_trunc('hour', measured_at, 'UTC') AS hr,
                   lag(percent) OVER (ORDER BY measured_at) AS prev_percent,
                   lead(percent) OVER (ORDER BY measured_at) AS next_percent
              FROM oura_ble_battery_poll
             WHERE user_id = ${userId} AND measured_at >= ${windowFrom}
               AND measured_at <= ${to.toISOString()}::timestamptz
          ) w
      ) x
     WHERE measured_at >= ${detailFrom.toISOString()}::timestamptz
        OR rn = 1
        OR charging IS TRUE
        OR percent > prev_percent
        OR next_percent > percent
    ) kept
     WHERE TRUE
       ${out.before ? sql`AND measured_at < ${out.before.toISOString()}::timestamptz` : sql``}
       ${out.atOrAfter ? sql`AND measured_at >= ${out.atOrAfter.toISOString()}::timestamptz` : sql``}
     ORDER BY measured_at ASC`)
  return rows.map(r => ({ tsMs: new Date(r.measured_at).getTime(), percent: Number(r.percent), charging: r.charging }))
}

/** Writes the rows; returns the timestamps actually inserted or changed (a row the `setWhere` arm
 *  leaves alone is not returned), so a caller can tell new heart rate from a re-read (#3078). */
async function writeHeartrateRows(
  db: Db, userId: string, rows: { timestamp: Date; bpm: number; source: string | null; context?: string | null }[], setWhere: SQL,
): Promise<Date[]> {
  if (rows.length === 0) return []
  // Collapse repeats on the conflict target BEFORE the insert — one duplicated timestamp otherwise
  // discards an entire 5,000-point CHUNK, which is what Q-214 was (see `collapse-conflicts.ts`).
  // Last value wins, matching the arms' bare excluded.* semantics.
  const values = collapseOnConflict(
    rows.map(r => ({ userId, timestamp: r.timestamp, bpm: r.bpm, source: r.source, context: r.context ?? null })),
    r => r.timestamp.getTime(),
  )
  // 4 params/row → chunk well under pg's 65535 bind-parameter ceiling. A BLE
  // rollup can produce thousands of binned rows in one pass.
  const CHUNK = 5000
  const changed: Date[] = []
  for (let i = 0; i < values.length; i += CHUNK) {
    const written = await db.insert(s.ouraHeartrate)
      .values(values.slice(i, i + CHUNK))
      // The conflict target is (user_id, timestamp), so the matched row is already user-scoped.
      .onConflictDoUpdate({
        target: [s.ouraHeartrate.userId, s.ouraHeartrate.timestamp],
        // `context` is the writer's own label (only Oura Cloud has one, #2982); a row another writer
        // takes over carries that writer's, which for every other writer is none.
        set: { bpm: sql`excluded.bpm`, source: sql`excluded.source`, context: sql`excluded.context`, updatedAt: sql`now()` },
        setWhere,
      })
      .returning({ timestamp: s.ouraHeartrate.timestamp })
    for (const r of written) changed.push(r.timestamp)
  }
  // #3774: a row for an earlier day (a ring back in range, a strap upload) changes the kept part of
  // the day's observed profile. This runs when the statement returns, which is after the commit
  // for a caller on the pool; a caller inside its own transaction must report again once it commits.
  dropObservedHrDayFor(userId, changed)

  const now = Date.now()
  if (shouldPrune(lastHeartrateStorePrune, now, HR_PRUNE_THROTTLE_MS)) {
    lastHeartrateStorePrune = now
    pruneHeartrate(db).catch(err => recordPruneFailure(db, 'oura_heartrate', err))
  }
  return changed
}

/** Delete heart rate past `HR_RETENTION_DAYS`, first freezing the calorie gate's verdict for every
 *  workout whose series is about to lose a reading (#3150). One transaction, so a series is never
 *  deleted without its verdict stored; `now()` is the transaction's start, so both statements cut at
 *  the same instant. Takes a transaction too (it nests as a savepoint), which is how its tests roll
 *  the global delete back. */
export async function pruneHeartrate(db: Db | Tx): Promise<void> {
  const cutoff = sql`now() - (${HR_RETENTION_DAYS} || ' days')::interval`
  await db.transaction(async tx => {
    await freezeWorkoutHrDensity(tx, cutoff)
    await tx.execute(sql`DELETE FROM oura_heartrate WHERE timestamp < ${cutoff}`)
  })
  // #3774: no kept observed profile is dropped here, because none can hold a deleted row: the prune
  // cuts at `HR_RETENTION_DAYS` and the longest observed window is 90 days.
  // `observed-hr-day-cache.test.ts` fails if those two numbers ever meet.
}

/** Drop a user's kept observed-profile counts for the heart-rate rows just written or deleted. */
export function dropObservedHrDayFor(userId: string, changed: readonly Date[]): void {
  if (changed.length === 0) return
  dropSessionHrr(userId)   // #4338: a finished workout's recovery reads these rows
  let earliestMs = Infinity
  let latestMs = -Infinity
  for (const d of changed) { earliestMs = Math.min(earliestMs, d.getTime()); latestMs = Math.max(latestMs, d.getTime()) }
  dropObservedHrDay(userId, { earliestMs, latestMs })
}

// ── Coarse trend buckets (RRD ladder) ─────────────────────────────────────────
// B1 (Phase-2 durability): the durable server backup of the on-device `oura_bucket`
// coarse tiers. Device-computed, never server-computed. Forever-retained (no prune).

export interface OuraBucketRow {
  tier: string
  bucketStartMs: number
  bucketStartDs: number
  localDate: string
  hrMean: number | null
  hrMin: number | null
  hrMax: number | null
  hrvRmssdMs: number | null
  spo2Pct: number | null
  perfusionIndex: number | null
  skinTempC: number | null
  metMean: number | null
  metMinutes: number | null
  motionMad: number | null
  ibiMs: string | null
  sampleCount: number | null
}

export async function upsertOuraBucket(db: Db, userId: string, rows: OuraBucketRow[]) {
  if (rows.length === 0) return
  // Same 21000 hazard as `upsertOuraHeartrate`, and worse per failure: a duplicated
  // (tier, bucket_start_ms) discards 2,000 buckets. Bare excluded.* arm → last wins.
  const values = collapseOnConflict(
    rows.map(r => ({ userId, ...r })),
    r => `${r.tier}\u0000${r.bucketStartMs}`,
  )
  // ~17 cols/row → stay well under pg's 65535 bind-parameter ceiling.
  const CHUNK = 2000
  // Bump `updated_at` ONLY when a metric actually changed, so an idempotent re-roll of the
  // forever-retained tiers doesn't churn the Track-B sync (every re-roll would otherwise
  // re-sync every bucket). Conflict target (user_id, tier, bucket_start_ms) is user-scoped.
  const changed = sql`
    ${s.ouraBucket.bucketStartDs} IS DISTINCT FROM excluded.bucket_start_ds OR
    ${s.ouraBucket.localDate} IS DISTINCT FROM excluded.local_date OR
    ${s.ouraBucket.hrMean} IS DISTINCT FROM excluded.hr_mean OR
    ${s.ouraBucket.hrMin} IS DISTINCT FROM excluded.hr_min OR
    ${s.ouraBucket.hrMax} IS DISTINCT FROM excluded.hr_max OR
    ${s.ouraBucket.hrvRmssdMs} IS DISTINCT FROM excluded.hrv_rmssd_ms OR
    ${s.ouraBucket.spo2Pct} IS DISTINCT FROM excluded.spo2_pct OR
    ${s.ouraBucket.perfusionIndex} IS DISTINCT FROM excluded.perfusion_index OR
    ${s.ouraBucket.skinTempC} IS DISTINCT FROM excluded.skin_temp_c OR
    ${s.ouraBucket.metMean} IS DISTINCT FROM excluded.met_mean OR
    ${s.ouraBucket.metMinutes} IS DISTINCT FROM excluded.met_minutes OR
    ${s.ouraBucket.motionMad} IS DISTINCT FROM excluded.motion_mad OR
    ${s.ouraBucket.ibiMs} IS DISTINCT FROM excluded.ibi_ms OR
    ${s.ouraBucket.sampleCount} IS DISTINCT FROM excluded.sample_count`
  for (let i = 0; i < values.length; i += CHUNK) {
    await db.insert(s.ouraBucket)
      .values(values.slice(i, i + CHUNK))
      .onConflictDoUpdate({
        target: [s.ouraBucket.userId, s.ouraBucket.tier, s.ouraBucket.bucketStartMs],
        set: {
          bucketStartDs: sql`excluded.bucket_start_ds`,
          localDate: sql`excluded.local_date`,
          hrMean: sql`excluded.hr_mean`,
          hrMin: sql`excluded.hr_min`,
          hrMax: sql`excluded.hr_max`,
          hrvRmssdMs: sql`excluded.hrv_rmssd_ms`,
          spo2Pct: sql`excluded.spo2_pct`,
          perfusionIndex: sql`excluded.perfusion_index`,
          skinTempC: sql`excluded.skin_temp_c`,
          metMean: sql`excluded.met_mean`,
          metMinutes: sql`excluded.met_minutes`,
          motionMad: sql`excluded.motion_mad`,
          ibiMs: sql`excluded.ibi_ms`,
          sampleCount: sql`excluded.sample_count`,
          updatedAt: sql`now()`,
        },
        setWhere: changed,
      })
  }
}

// ── Track-B dedicated timeseries pull (B2) ────────────────────────────────────
// The high-volume Oura time-series (`oura_heartrate` ~288 pts/day; coarse `oura_bucket`)
// do NOT ride the shared `getSyncDelta` Promise.all fan-out — a 100-page restore there
// would monopolise the pool (the I19 lesson, adapter.ts single-connection rollup fix).
// This dedicated pull serves BOTH tables on ONE checked-out connection (never a
// Promise.all of two pooled reads) with a keyset `(updated_at, id)` cursor.
//
// The keyset cursor is exact — safe here precisely because this is single-domain per
// query (one id-space, no cross-domain comparison), so it needs none of the shared
// scalar cursor's lossy `−1ms` overlap. Rows sharing one `updated_at` (e.g. a whole
// rollup chunk stamped with the same `now()`) are disambiguated by `id` and drain fully
// across pages — the shared scalar cursor would stall on exactly that batch. This is why
// the keyset lives ONLY in this endpoint and `lib/sync/cursor.ts` stays unchanged.
//
// Retention: HR is a rolling 180-day window (prune in upsertOuraHeartrate); coarse
// buckets are forever-retained. The server `oura_bucket` table is device-fed (coarse
// tiers only, by construction) so no tier filter is needed.
export interface TimeseriesCursor { updatedAt: string; id: string }
export interface TimeseriesPage<T> { rows: T[]; cursor: TimeseriesCursor | null; hasMore: boolean }

export interface OuraHrDeltaRow {
  id: string; timestamp: string; bpm: number; source: string | null; updatedAt: string
}
export interface OuraBucketDeltaRow extends OuraBucketRow { id: string; updatedAt: string }

// Per-domain page budget. A full-history restore drains ~54k HR rows in ~54000/2000 ≈ 27
// pages; a single response is bounded so no request returns an unbounded payload.
export const TIMESERIES_ROW_BUDGET = 2000

async function pullKeyset<T>(
  client: import('pg').PoolClient,
  table: 'oura_heartrate' | 'oura_bucket',
  columns: string,
  userId: string,
  cursor: TimeseriesCursor | null,
  budget: number,
  map: (row: Record<string, unknown>) => T,
): Promise<TimeseriesPage<T>> {
  // Keyset paging: (updated_at > ts) OR (updated_at = ts AND id > id). A null cursor
  // (first page / full restore) matches all rows. Uses the (user_id, updated_at, id)
  // index added in migrations 130/137.
  const { rows } = await client.query(
    `SELECT ${columns}, updated_at AS "updatedAt"
       FROM ${table}
      WHERE user_id = $1
        AND ($2::timestamptz IS NULL
             OR updated_at > $2::timestamptz
             OR (updated_at = $2::timestamptz AND id > $3::uuid))
      ORDER BY updated_at ASC, id ASC
      LIMIT $4::int`,
    [userId, cursor?.updatedAt ?? null, cursor?.id ?? null, budget],
  )
  const mapped = rows.map(map)
  const last = rows.length ? rows[rows.length - 1] as { id: string; updatedAt: string | Date } : null
  return {
    rows: mapped,
    // On an empty page keep the caller's cursor so the client can blindly persist
    // response.cursor without a null overwriting a real position.
    cursor: last ? { updatedAt: new Date(last.updatedAt).toISOString(), id: last.id } : cursor,
    hasMore: rows.length === budget,
  }
}

/**
 * Track-B's dedicated timeseries pull: intraday HR and coarse buckets, by keyset cursor.
 *
 * **It has no production caller, and that is a decision rather than an oversight (Q-180, decided
 * 2026-08-14).** Its only caller was `/api/sync/oura-timeseries`, deleted with owner approval in
 * Q-136 — a route that had sat unreachable since it was written, because the client driver it
 * needed was never built (`restoreFromCloud` says so in its own doc comment).
 *
 * Kept, on three measured facts rather than a preference:
 *
 *  1. `ouraHeartrate` appears **nowhere** in `SyncDelta`. Intraday HR reaches a fresh device by no
 *     other path — `restoreFromCloud` drains only the day-grained delta.
 *  2. The **server** is the archive: the owner's 2026-08-02 retention decision makes the
 *     device-local raw store a 14-day rolling window, so a re-install or a new phone loses intraday
 *     history that still exists server-side.
 *  3. It costs nothing at runtime, and the stated direction is multi-device.
 *
 * So whoever writes the restore driver has the DB half waiting, proven by
 * `__tests__/oura-timeseries-pull.test.ts`. **This comment is the point of the decision** — the
 * entry's real complaint was that an uncalled method costs a paragraph in every dead-code sweep.
 * Re-litigate it only if the device stops needing a cloud restore of intraday HR.
 *
 * **⚠ ITS INDEX IS GONE, AND THE DRIVER MUST RECREATE IT (BF-55, migration 249).** Point 3 above
 * said this "costs nothing at runtime" and that was true of the *method*; the index was never in
 * that accounting. `oura_heartrate_user_updated (user_id, updated_at, id)` measured **21 MB at
 * `idx_scan` 0** — a quarter of the whole database's index budget, plus write amplification on the
 * app's highest-volume insert — so it was dropped and the method kept.
 *
 * Without it these keyset queries fall back to a scan, which is fine at test size and is **not**
 * fine against 87 k+ production rows. Recreating it is one statement, and it belongs in the same
 * change as the driver rather than in a later "why is restore slow" investigation:
 *
 * ```sql
 * CREATE INDEX IF NOT EXISTS oura_heartrate_user_updated ON oura_heartrate(user_id, updated_at, id);
 * ```
 *
 * **⚠ AND IT MUST NOT TRUST THE KEYSET AS ITS RESUME POINT (#3654).** The keyset is exact about ties,
 * but `updated_at` is `now()`, a writer's transaction start, and a row is visible only at COMMIT. A
 * row stamped before the last page's last row but committed after that page was read is behind the
 * cursor for good. The shared delta pull fixed this with an overlap (`SYNC_PULL_OVERLAP_MS`); the
 * driver must do the same, resuming a finished drain from a cursor that far back.
 */
export async function getOuraTimeseriesDelta(
  userId: string,
  opts: { heartrate?: TimeseriesCursor | null; bucket?: TimeseriesCursor | null; budget?: number },
): Promise<{ heartrate: TimeseriesPage<OuraHrDeltaRow>; bucket: TimeseriesPage<OuraBucketDeltaRow> }> {
  const budget = Math.min(Math.max(1, opts.budget ?? TIMESERIES_ROW_BUDGET), TIMESERIES_ROW_BUDGET)
  const pool = getPool()
  const client = await pool.connect()
  try {
    // Sequential on the SAME connection — never Promise.all (that checks out two pooled
    // connections at once and can starve the pool under a concurrent restore loop).
    const heartrate = await pullKeyset<OuraHrDeltaRow>(
      client, 'oura_heartrate', 'id, timestamp, bpm, source', userId, opts.heartrate ?? null, budget,
      (r) => ({
        id: r.id as string,
        timestamp: new Date(r.timestamp as string | Date).toISOString(),
        bpm: r.bpm as number,
        source: (r.source as string | null) ?? null,
        updatedAt: new Date(r.updatedAt as string | Date).toISOString(),
      }),
    )
    const bucket = await pullKeyset<OuraBucketDeltaRow>(
      client, 'oura_bucket',
      'id, tier, bucket_start_ms AS "bucketStartMs", bucket_start_ds AS "bucketStartDs", ' +
      'local_date AS "localDate", hr_mean AS "hrMean", hr_min AS "hrMin", hr_max AS "hrMax", ' +
      'hrv_rmssd_ms AS "hrvRmssdMs", spo2_pct AS "spo2Pct", perfusion_index AS "perfusionIndex", ' +
      'skin_temp_c AS "skinTempC", met_mean AS "metMean", met_minutes AS "metMinutes", ' +
      'motion_mad AS "motionMad", ibi_ms AS "ibiMs", sample_count AS "sampleCount"',
      userId, opts.bucket ?? null, budget,
      (r) => ({
        id: r.id as string,
        tier: r.tier as string,
        bucketStartMs: Number(r.bucketStartMs),
        bucketStartDs: Number(r.bucketStartDs),
        localDate: r.localDate as string,
        hrMean: r.hrMean as number | null,
        hrMin: r.hrMin as number | null,
        hrMax: r.hrMax as number | null,
        hrvRmssdMs: r.hrvRmssdMs as number | null,
        spo2Pct: r.spo2Pct as number | null,
        perfusionIndex: r.perfusionIndex as number | null,
        skinTempC: r.skinTempC as number | null,
        metMean: r.metMean as number | null,
        metMinutes: r.metMinutes as number | null,
        motionMad: r.motionMad as number | null,
        ibiMs: (r.ibiMs as string | null) ?? null,
        sampleCount: r.sampleCount as number | null,
        updatedAt: new Date(r.updatedAt as string | Date).toISOString(),
      }),
    )
    return { heartrate, bucket }
  } finally {
    client.release()
  }
}

export async function getHrForWindow(db: Db, userId: string, from: Date, to: Date) {
  const rows = await db
    .select({ timestamp: s.ouraHeartrate.timestamp, bpm: s.ouraHeartrate.bpm, source: s.ouraHeartrate.source })
    .from(s.ouraHeartrate)
    .where(and(
      eq(s.ouraHeartrate.userId, userId),
      gte(s.ouraHeartrate.timestamp, from),
      lte(s.ouraHeartrate.timestamp, to),
    ))
    .orderBy(asc(s.ouraHeartrate.timestamp))
  return mergeHrSources(rows)
}

/**
 * The same profile `computeObservedHr` produces, computed in SQL — one row instead of the whole
 * window.
 *
 * RV-181. `getHrForWindow` was 565 s of 1,117 s of all database time over 25.2 days (12,591 calls,
 * 44.84 ms mean, 16,843 rows a call, 212 M rows total), and the great majority of that is the
 * seven callers of `resolveHrProfile`, each dragging back 90 days — 133,041 rows after the merge,
 * measured 2026-09-25 — to read six numbers off it.
 *
 * **Every rule `computeObservedHr` applies is reproduced here, and the equivalence is tested rather
 * than asserted** (`observed-hr-sql-equivalence.test.ts` runs both paths over the same rows):
 * `mergeHrSources` first — an aggregator row (Health Connect) is dropped when a device row lies
 * within `AGGREGATOR_COVER_MS` of it, and a ring row is dropped when a chest-strap row shares its
 * 10-second bucket; both coverage sets are built from rows *inside the window*, which is why each
 * subquery carries the same bounds as the outer one; then the plausible band; then `min`/`max` as k-th
 * order statistics **with multiplicity**, which `ORDER BY … OFFSET k-1 LIMIT 1` gives exactly and
 * `percentile_disc` does not. The mean comes back unrounded and TypeScript rounds it, so the
 * rounding rule stays in one language.
 *
 * **What this is NOT is the 8× win RV-181's evidence line implies**, and the difference is worth
 * stating because the number in that line is the reason to do the work. Sweep 51's "54 ms" was a
 * plain aggregate over the raw window — no strap merge. Measured against production on 2026-09-25:
 * that plain form is 67 ms, the merge-preserving form here is 225–260 ms warm, and the row fetch it
 * replaces is ~360 ms. So the saving is about a third of the database time, not seven eighths. The
 * rest of the win is that 133,041 rows stop crossing the wire and stop being materialised in Node
 * on every resolve.
 */
/**
 * Each epoch's robust clock offset, computed in the database — one row per epoch instead of the
 * whole anchor log.
 *
 * RV-182 ②. `getOuraClockAnchors` was **2,190 calls returning 9,736 rows each, 106 s, 9.4% of all
 * database time**, and every one of those callers reduced the rows to a single scalar per epoch and
 * threw the rest away. `robustOffsetMs` takes the 10th-percentile *lag* — an order statistic, so it
 * is `ORDER BY … OFFSET floor(n * 0.1) LIMIT 1`, matching `Math.floor(lags.length * 0.1)` exactly.
 * **Not `percentile_disc`**, which uses a different rank rule and disagrees at small n; the same
 * trap RV-181 documented.
 *
 * **The formulation matters more than it looks, and the obvious one is slower than what it
 * replaces.** Measured against production on 2026-09-25: the series read is ~48 ms; expressing this
 * with `row_number() OVER (PARTITION BY epoch …)` costs **53–67 ms**, because the window sorts all
 * 12,591 rows — a regression. Counting first and taking a top-N with `OFFSET` is **19–27 ms** warm.
 * Both return the identical offset; only one is worth shipping.
 *
 * `floor(extract(epoch FROM anchor_utc) * 1000)` truncates to whole milliseconds because the JS
 * path reads `new Date(anchor_utc).getTime()`, which does the same — without it a stored
 * microsecond would put the two paths a fraction apart.
 */
export async function getOuraClockOffsets(db: Db, userId: string): Promise<ClockOffsets> {
  if (!userReadMemosEnabled()) return computeOuraClockOffsets(db, userId)
  // #3793 ①: the anchor log is insert-only, so the newest row names the whole set and its offsets
  // (841 calls at 32 ms, unchanged since 17 Oct). One indexed row decides whether the kept answer
  // still holds; the one insert (`insertOuraRawSamples`) also drops it, which covers a row committed
  // out of `created_at` order.
  const [newest] = await db.select({ id: s.ouraBleClockAnchors.id }).from(s.ouraBleClockAnchors)
    .where(eq(s.ouraBleClockAnchors.userId, userId))
    .orderBy(desc(s.ouraBleClockAnchors.createdAt), desc(s.ouraBleClockAnchors.id))
    .limit(1)
  const kept = await clockOffsetsMemo.get(userId, newest ? String(newest.id) : 'none', () => computeOuraClockOffsets(db, userId))
  // A copy, so a caller that adds to its map cannot change the next caller's answer.
  return { epoch: kept.epoch, offsets: new Map(kept.offsets) }
}

/** #3793 ①: one entry per user, cleared by a new anchor row (or the row id moving), else 6 hours. */
const clockOffsetsMemo = createUserReadMemo<ClockOffsets>('oura-clock-offsets', { maxEntries: 64, maxAgeMs: 6 * 3_600_000 })

/** Forget the user's kept clock offsets. Called after an anchor row is written. */
export function dropOuraClockOffsets(userId: string): void { clockOffsetsMemo.drop(userId) }

async function computeOuraClockOffsets(db: Db, userId: string): Promise<ClockOffsets> {
  const res = await db.execute<{ epoch: number; offset_ms: string | null }>(sql`
    WITH lags AS (
      SELECT epoch,
             floor(extract(epoch FROM anchor_utc) * 1000) - anchor_ds * 100 AS lag_ms
      FROM oura_ble_clock_anchors
      WHERE user_id = ${userId}
    ),
    per_epoch AS (
      -- The ::float8 cast is load-bearing. Bound beside a bigint count(*) the parameter is
      -- inferred as bigint and 0.1 is rejected outright; the cast also makes this the same IEEE
      -- double multiply as the JS lags.length * LAG_PERCENTILE, so the two floors cannot part.
      SELECT epoch, floor(count(*) * ${LAG_PERCENTILE}::float8)::int AS idx FROM lags GROUP BY epoch
    )
    SELECT p.epoch,
           (SELECT l.lag_ms::bigint FROM lags l WHERE l.epoch = p.epoch
              ORDER BY l.lag_ms OFFSET p.idx LIMIT 1) AS offset_ms
    FROM per_epoch p
  `)
  const rows = (res as unknown as { rows: { epoch: number; offset_ms: string | null }[] }).rows
  const offsets = new Map<number, number | null>()
  let epoch: number | null = null
  for (const r of rows) {
    const ep = Number(r.epoch)
    offsets.set(ep, r.offset_ms == null ? null : Number(r.offset_ms))
    if (epoch == null || ep > epoch) epoch = ep
  }
  return { epoch, offsets }
}

/**
 * Which rows of a window `mergeHrSources` reads, as the two conditions on `h`. Written once so the
 * profile query and the per-bpm counts below cannot apply different rules. `from`/`to` bound the
 * rows that may decide another row, which is the whole window whatever part of it `h` ranges over.
 * `rows` is that part, both ends taken as inclusive.
 *
 * #4992: the strap's 10-second buckets are read once, as one set of merged time ranges that each
 * row is looked up in. Asking the table once per row was about 92,000 index probes over 90 days.
 * Do not rewrite this as `NOT IN (SELECT bucket …)`: that is a hash only while Postgres expects it
 * to fit `work_mem`, and past that it rescans the strap rows for every row and does not finish.
 * A strap row can only decide rows in its own bucket, so the set is read from within one bucket of
 * `rows`; a read of today alone does not build 90 days of it.
 */
export function mergedHrRowIsRead(
  userId: string, from: Date, to: Date, rows: { from: Date; to: Date } = { from, to },
): SQL {
  const aggregators = sql.join(AGGREGATOR_HR_SOURCES.map(a => sql`${a}`), sql`, `)
  const coverSec = AGGREGATOR_COVER_MS / 1000
  const strapFrom = new Date(Math.max(from.getTime(), rows.from.getTime() - STRAP_BUCKET_MS))
  const strapTo = new Date(Math.min(to.getTime(), rows.to.getTime() + STRAP_BUCKET_MS))
  return sql`(COALESCE(h.source, '') NOT IN (${aggregators}) OR NOT EXISTS (
          SELECT 1 FROM oura_heartrate dv
          WHERE dv.user_id = ${userId}
            AND COALESCE(dv.source, '') NOT IN (${aggregators})
            AND dv.timestamp >= ${from} AND dv.timestamp <= ${to}
            AND dv.timestamp >= h.timestamp - make_interval(secs => ${coverSec}::float8)
            AND dv.timestamp <= h.timestamp + make_interval(secs => ${coverSec}::float8)
        ))
        AND (h.source = 'chest_strap' OR NOT (
          SELECT COALESCE(range_agg(tstzrange(b.at, b.at + interval '10 seconds')), '{}'::tstzmultirange)
          FROM (
            SELECT date_bin('10 seconds', st.timestamp, timestamptz '1970-01-01 00:00:00+00') AS at
            FROM oura_heartrate st
            WHERE st.user_id = ${userId}
              AND st.source = 'chest_strap'
              AND st.timestamp >= ${strapFrom} AND st.timestamp <= ${strapTo}
            GROUP BY 1
          ) b
        ) @> h.timestamp)`
}

/** How many merged readings a slice of a window has at each bpm. `rows` is the slice `h` ranges
 *  over (`before` exclusive, `through` inclusive); `window` bounds the rows that decide them. */
async function getMergedHrCounts(
  db: Db, userId: string, window: { from: Date; to: Date },
  rows: { from: Date; before: Date } | { from: Date; through: Date },
): Promise<Map<number, number>> {
  const upper = 'before' in rows ? sql`h.timestamp < ${rows.before}` : sql`h.timestamp <= ${rows.through}`
  const res = await db.execute<{ bpm: number; n: number }>(sql`
    SELECT h.bpm, count(*)::int AS n
    FROM oura_heartrate h
    WHERE h.user_id = ${userId}
      AND h.timestamp >= ${rows.from} AND ${upper}
      AND ${mergedHrRowIsRead(userId, window.from, window.to,
        { from: rows.from, to: 'before' in rows ? rows.before : rows.through })}
    GROUP BY h.bpm
  `)
  const counts = new Map<number, number>()
  for (const r of (res as unknown as { rows: { bpm: number; n: number }[] }).rows) counts.set(Number(r.bpm), Number(r.n))
  return counts
}

/**
 * `getObservedHrProfile` for a caller that knows the user's timezone: the same profile, with the
 * part of the window before the user's local midnight worked out once a day (#3774).
 *
 * The split, and why it gives the identical answer rather than a close one, is in
 * `observed-hr-day-cache.ts`; `observed-hr-day-cache.test.ts` runs this and the direct query over
 * the same rows through a day and across midnight. A window that can't be split, and every call
 * while the cache is off (under test), runs the direct query.
 */
export async function getObservedHrProfileForDay(
  db: Db, userId: string, from: Date, to: Date, tz: string,
): Promise<ObservedHrProfile> {
  const split = observedHrDayCacheEnabled() ? splitObservedWindow(from, to, tz) : null
  if (!split) return getObservedHrProfile(db, userId, from, to)
  // The kept part reads the window as ending at midnight. No row before `closedEnd` is decided by a
  // later one, so that is the same set the full window gives, and it does not move with `to`.
  const closed = await closedObservedCounts(userId, from, split, () => {
    observedHrQueryCounts.closedFill++
    return getMergedHrCounts(db, userId, { from, to: split.midnight }, { from, before: split.closedEnd })
  })
  observedHrQueryCounts.todayOnly++
  const today = await getMergedHrCounts(db, userId, { from, to }, { from: split.closedEnd, through: to })
  const counts = new Map(closed)
  for (const [bpm, n] of today) counts.set(bpm, (counts.get(bpm) ?? 0) + n)
  return observedHrFromCounts(counts)
}

export async function getObservedHrProfile(
  db: Db, userId: string, from: Date, to: Date,
): Promise<ObservedHrProfile> {
  const k = CORROBORATION
  observedHrQueryCounts.direct++
  const rows = await db.execute<{
    merged_count: number; sample_count: number
    avg_bpm: string | null; highest: number | null; kth_max: number | null; kth_min: number | null
  }>(sql`
    WITH merged AS MATERIALIZED (
      SELECT h.bpm
      FROM oura_heartrate h
      WHERE h.user_id = ${userId}
        AND h.timestamp >= ${from} AND h.timestamp <= ${to}
        AND ${mergedHrRowIsRead(userId, from, to)}
    )
    SELECT
      (SELECT count(*) FROM merged)::int AS merged_count,
      (SELECT count(*) FROM merged WHERE bpm >= ${PLAUSIBLE_MIN_BPM} AND bpm <= ${PLAUSIBLE_MAX_BPM})::int AS sample_count,
      (SELECT avg(bpm) FROM merged WHERE bpm >= ${PLAUSIBLE_MIN_BPM} AND bpm <= ${PLAUSIBLE_MAX_BPM}) AS avg_bpm,
      (SELECT max(bpm) FROM merged WHERE bpm >= ${PLAUSIBLE_MIN_BPM} AND bpm <= ${PLAUSIBLE_MAX_BPM}) AS highest,
      (SELECT bpm FROM merged WHERE bpm >= ${PLAUSIBLE_MIN_BPM} AND bpm <= ${PLAUSIBLE_MAX_BPM}
         ORDER BY bpm DESC OFFSET ${k - 1} LIMIT 1) AS kth_max,
      (SELECT bpm FROM merged WHERE bpm >= ${PLAUSIBLE_MIN_BPM} AND bpm <= ${PLAUSIBLE_MAX_BPM}
         ORDER BY bpm ASC  OFFSET ${k - 1} LIMIT 1) AS kth_min
  `)
  const r = (rows as unknown as { rows: Record<string, unknown>[] }).rows[0]
  const mergedCount = Number(r?.merged_count ?? 0)
  const sampleCount = Number(r?.sample_count ?? 0)
  const outOfBandRejected = mergedCount - sampleCount

  if (sampleCount === 0) {
    return {
      min: null, max: null, avg: null, sampleCount: 0, isReliable: false,
      outOfBandRejected: mergedCount, highestPlausible: null,
    }
  }
  const avg = Math.round(Number(r.avg_bpm))
  const isReliable = sampleCount >= MIN_RELIABLE_SAMPLES
  // Fewer readings than the corroboration depth: there is no k-th highest, so the profile reports
  // the mean only — the same refusal `computeObservedHr` makes rather than falling back to a bare max.
  if (sampleCount < k) {
    return { min: null, max: null, avg, sampleCount, isReliable, outOfBandRejected, highestPlausible: null }
  }
  return {
    min: Number(r.kth_min), max: Number(r.kth_max), avg, sampleCount, isReliable,
    outOfBandRejected, highestPlausible: Number(r.highest),
  }
}

// ── Time-in-HR-zone rollup cache (daily_zone_minutes, migration 129) ──────────────────────
// Server-side derived cache: recomputed on read from oura_heartrate via the pure zone-minutes
// primitive. NOT an offline-first user-write domain (no local store / outbox).

export interface DayZoneSeconds { day: string; seconds: [number, number, number, number, number] }

/** Compute one local day's zone-seconds from stored HR, using the caller's zone profile. Pure DB
 *  read → primitive; no persistence here. Null when the day has no usable heart rate: missing, never
 *  a day of zero zone minutes (#2985). */
export async function computeDayZoneSeconds(
  db: Db, userId: string, day: string, tz: string,
  profile: { maxHr: number; restingHr: number },
): Promise<[number, number, number, number, number] | null> {
  const from = fromZonedTime(`${day}T00:00:00`, tz)
  const to = fromZonedTime(`${day}T23:59:59`, tz)
  // #2437, #3114: a sparse Health Connect hour or Oura stretch is missing, the same rule the Activity score applies.
  const rows = dropSparseHrHours(await getHrForWindow(db, userId, from, to), tz).rows
  if (rows.length === 0) return null
  const readings: HrReading[] = rows.map(r => ({
    timestamp: (r.timestamp instanceof Date ? r.timestamp : new Date(r.timestamp)).getTime(),
    bpm: r.bpm,
  }))
  const zones = computeHrZones(profile)
  const windows = activityHrWindows(await dayActivityWindowInputs(db, userId, day, from, to), tz)
  return accumulateZoneSeconds(readings, zones, { windows }) as [number, number, number, number, number]
}

/** The workouts and activity logs that can fall on a local day [from, to], for its heart-rate
 *  windows (#3775): inside one, a gap counts up to 5½ min. Tombstoned rows are not workouts. A log
 *  from the day before is read too, since one that starts before midnight runs into the day. */
async function dayActivityWindowInputs(db: Db, userId: string, day: string, from: Date, to: Date) {
  const [sessions, activityLogs] = await Promise.all([
    db.select({ startedAt: s.workoutSessions.startedAt, completedAt: s.workoutSessions.completedAt })
      .from(s.workoutSessions)
      .where(and(
        eq(s.workoutSessions.userId, userId),
        isNull(s.workoutSessions.deletedAt),
        lte(s.workoutSessions.startedAt, to),
        gte(s.workoutSessions.completedAt, from),
      )),
    db.select({
      date: s.activityLogs.date, startTime: s.activityLogs.startTime,
      endTime: s.activityLogs.endTime, durationMin: s.activityLogs.durationMin,
    })
      .from(s.activityLogs)
      .where(and(
        eq(s.activityLogs.userId, userId),
        isNull(s.activityLogs.deletedAt),
        gte(s.activityLogs.date, shiftDateStr(day, -1)),
        lte(s.activityLogs.date, day),
      )),
  ])
  return { sessions, activityLogs }
}

// Inclusive YYYY-MM-DD day iterator using Date.UTC overflow normalisation (never string-splice
// arithmetic — see the Date Arithmetic rule).
function eachDay(fromDay: string, toDay: string): string[] {
  const out: string[] = []
  const [fy, fm, fd] = fromDay.split('-').map(Number)
  const [ty, tm, td] = toDay.split('-').map(Number)
  let cur = Date.UTC(fy, fm - 1, fd)
  const end = Date.UTC(ty, tm - 1, td)
  while (cur <= end) {
    const dt = new Date(cur)
    out.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`)
    cur += 86_400_000
  }
  return out
}

// Days older than this can no longer be recomputed — the raw oura_heartrate series is pruned at the
// same horizon (`HR_RETENTION_DAYS`, upsertOuraHeartrate above), which is why this reads it rather
// than repeating the number. So a cached day past it keeps its frozen split even on a profile
// mismatch: it is the permanent record once HR thins (review H-4, Design §2).
const ZONE_HR_RETENTION_DAYS = HR_RETENTION_DAYS

/** The first day whose zone split can still be recomputed from raw HR, given the user's local
 *  `today`. A cached day before it is the permanent record. The read and the writers' invalidation
 *  below both use this, so they can't disagree about which days are frozen.
 *
 *  It is `today − (retention − 1)`, not `today − retention` (#3862 item 2): the HR prune cuts at
 *  `now() − 180 d`, a clock time, so by the time anyone reads it the day `today − 180` has already
 *  lost its morning. A recompute there would count part of a day and stamp it as final, so that day
 *  is treated as past retention too. */
export function zoneRetentionCutoff(today: string): string {
  return shiftDateStr(today, -(ZONE_HR_RETENTION_DAYS - 1))
}

// ── Invalidation: a writer marks a day stale, it never deletes the row (#3862 item 1) ─────────────
// A read loads the day's heart rate and workout windows, computes, then writes the row back. If a
// writer DELETED the row in between, the read's upsert would find nothing to conflict with and cache
// the stale value again. So a writer leaves a stale marker instead: the row stays (or is inserted, for
// a day not cached yet) with `max_hr` NULL, which no profile matches, and a fresh `computed_at`. The
// read only writes back over the exact row version it loaded (`computed_at` unchanged) or, if it
// loaded none, only where none exists yet. Postgres serialises both on the row's lock and the
// primary key, so this holds across every server process without a lock or a clock comparison, and
// also when the writer runs inside its own transaction.
//
// A marker keeps the day's old seconds. A marked day that ages past retention before anyone reads it
// is served as stored, the same as any frozen row; a marker inserted for an uncached day is all-zero,
// which reads as missing (#3801).

type ZoneMarkerDb = Pick<Db, 'insert'>

/** Mark these local days stale, for the next read to recompute. Skips any day past HR retention
 *  (#2828 N1: it could not be recomputed). Today is marked too, though a read never trusts it: a
 *  row for it can exist after a timezone change, and must not be trusted once the day is past. */
export async function markZoneMinutesStale(db: ZoneMarkerDb, userId: string, days: Iterable<string>, tz: string): Promise<void> {
  const today = formatInTimeZone(new Date(), tz, 'yyyy-MM-dd')
  const cutoff = zoneRetentionCutoff(today)
  const keep = [...new Set(days)].filter(d => d >= cutoff).sort()
  if (keep.length === 0) return
  // clock_timestamp(), not now(): inside a transaction now() is the transaction's start, and two
  // markers in one transaction must still differ from whatever a read loaded before it.
  await db.insert(s.dailyZoneMinutes)
    .values(keep.map(day => ({ userId, day, maxHr: null, restingHr: null, computedAt: sql`clock_timestamp()` })))
    .onConflictDoUpdate({
      target: [s.dailyZoneMinutes.userId, s.dailyZoneMinutes.day],
      set: { maxHr: null, computedAt: sql`clock_timestamp()` },
    })
}

/** Mark cached daily_zone_minutes days for `userId` stale on/after `fromDay` (inclusive), up to
 *  today. Called by the BLE rollup after it delete-and-reinserts oura_heartrate across its
 *  window, and by the Health Connect and Oura Cloud HR writers, so those days are recomputed on the
 *  next read instead of serving the pre-rewrite (often partial) split forever (review J-1/C-5 — the
 *  owns-its-rows analogue of a cache-group invalidation).
 *
 *  Never reaches past HR retention (#2828 N1). A cached day older than `zoneRetentionCutoff` can't
 *  be recomputed because its raw HR is already pruned. A history import can start 3,650 days back,
 *  so `fromDay` is clamped here for every caller: at most 180 days are marked. */
export async function deleteZoneMinutesFrom(db: Db, userId: string, fromDay: string, tz: string): Promise<void> {
  const today = formatInTimeZone(new Date(), tz, 'yyyy-MM-dd')
  const cutoff = zoneRetentionCutoff(today)
  const first = fromDay > cutoff ? fromDay : cutoff
  if (first > today) return
  await markZoneMinutesStale(db, userId, eachDay(first, today), tz)
}

// ── #3850: the workout and activity writers' half of the same invalidation ────────────────
// A day's split also depends on the workouts and activity logs that fall on it (#3775: inside one, a
// heart-rate gap counts up to 5½ min). So a writer of either marks the days it can move, exactly the
// days `dayActivityWindowInputs` would read the row for. Marking is the cheap direction: the next
// read recomputes, and a day it marks for nothing just costs one recompute.

/** The local days a completed workout session's windows fall on: every day its span touches. A
 *  session that was never completed has no window (`dayActivityWindowInputs` needs `completed_at`),
 *  so it moves no day. */
export function zoneDaysOfSession(startedAt: Date, completedAt: Date | null, tz: string): string[] {
  if (!completedAt) return []
  const first = formatInTimeZone(startedAt, tz, 'yyyy-MM-dd')
  const last = formatInTimeZone(completedAt, tz, 'yyyy-MM-dd')
  return last < first ? [first] : eachDay(first, last)
}

/** The local days an activity log dated `date` is read for: its own day and the next, since a log
 *  that starts before midnight runs into the day after (the reader looks one day back). */
export function zoneDaysOfActivityDate(date: string): string[] {
  return [date, shiftDateStr(date, 1)]
}

async function userZoneTz(db: Db, userId: string): Promise<string> {
  const [u] = await db.select({ timezone: s.users.timezone }).from(s.users).where(eq(s.users.id, userId)).limit(1)
  return u?.timezone ?? DEFAULT_TZ
}

type SessionSpan = { startedAt: Date; completedAt: Date | null }

/** The drops one `batchZoneMinutesDrops` call has collected, flushed once when it ends. */
interface ZoneDropBatch { userId: string; tz: string; sessionIds: Set<string>; spans: SessionSpan[]; activityDates: Set<string>; closed: boolean }

// Module-level, not per adapter: a helper that fetches its own repository (the session delete, the
// exercise-log delete) still lands in the batch of the push that called it.
const zoneDropBatch = new AsyncLocalStorage<ZoneDropBatch>()

function batchFor(userId: string): ZoneDropBatch | undefined {
  const b = zoneDropBatch.getStore()
  // A closed batch has flushed. Work started inside it but not awaited (the post-completion HR
  // pipeline) still sees it as its context, and must write its own drops rather than join a flush
  // that already ran.
  return b && b.userId === userId && !b.closed ? b : undefined
}

/** Run `fn` with every workout and activity zone drop for `userId` collected and written once when
 *  it ends (#3862 item 3), instead of a timezone read and a write per changed row. Marking later is
 *  still safe under the race above: a read that cached between a write and the flush is overwritten
 *  by the flush's marker. The flush runs even when `fn` throws. A failed flush is thrown when `fn`
 *  succeeded, so the push fails and the device sends it again (every mutation replays idempotently,
 *  and the replay marks the days); when `fn` already threw, its own error is the one kept. */
export async function batchZoneMinutesDrops<T>(db: Db, userId: string, tz: string, fn: () => Promise<T>): Promise<T> {
  if (batchFor(userId)) return fn()
  const batch: ZoneDropBatch = { userId, tz, sessionIds: new Set(), spans: [], activityDates: new Set(), closed: false }
  let threw = false
  try {
    return await zoneDropBatch.run(batch, fn)
  } catch (err) {
    threw = true
    throw err
  } finally {
    batch.closed = true
    try {
      await markZoneMinutesForWorkoutSessions(db, userId, [...batch.sessionIds], batch.spans, tz)
      await markZoneMinutesForActivityDates(db, userId, [...batch.activityDates], tz)
    } catch (err) {
      errorLog('[zone-minutes] batched invalidation failed', err)
      // Before batching, a failed drop failed its own mutation and the device retried it. Keep that:
      // a push whose writes landed but whose invalidation did not is reported as failed.
      if (!threw) throw err
    }
  }
}

/** A workout session writer's invalidation. `spans` are spans the session no longer has (read before
 *  a write that moves its times); `sessionIds` are read as stored now, tombstoned rows included,
 *  since a tombstone takes its window off the days it covered. `tz` saves the user's timezone read
 *  where the caller already has it. */
export async function deleteZoneMinutesForWorkoutSessions(
  db: Db, userId: string, sessionIds: readonly string[],
  spans: readonly SessionSpan[] = [], tz?: string,
): Promise<void> {
  if (sessionIds.length === 0 && spans.length === 0) return
  const batch = batchFor(userId)
  if (batch) {
    for (const id of sessionIds) batch.sessionIds.add(id)
    batch.spans.push(...spans)
    return
  }
  await markZoneMinutesForWorkoutSessions(db, userId, sessionIds, spans, tz)
}

async function markZoneMinutesForWorkoutSessions(
  db: Db, userId: string, sessionIds: readonly string[], spans: readonly SessionSpan[], tz?: string,
): Promise<void> {
  if (sessionIds.length === 0 && spans.length === 0) return
  const zone = tz ?? await userZoneTz(db, userId)
  const rows = sessionIds.length === 0 ? [] : await db
    .select({ startedAt: s.workoutSessions.startedAt, completedAt: s.workoutSessions.completedAt })
    .from(s.workoutSessions)
    .where(and(eq(s.workoutSessions.userId, userId), inArray(s.workoutSessions.id, [...sessionIds])))
  const days = [...rows, ...spans].flatMap(r => zoneDaysOfSession(r.startedAt, r.completedAt, zone))
  await markZoneMinutesStale(db, userId, days, zone)
}

/** An activity log writer's invalidation: pass every date the row had before and after the write. */
export async function deleteZoneMinutesForActivityDates(
  db: Db, userId: string, dates: readonly (string | null | undefined)[], tz?: string,
): Promise<void> {
  const real = dates.filter((d): d is string => typeof d === 'string' && d.length > 0)
  if (real.length === 0) return
  const batch = batchFor(userId)
  if (batch) {
    for (const d of real) batch.activityDates.add(d)
    return
  }
  await markZoneMinutesForActivityDates(db, userId, real, tz)
}

async function markZoneMinutesForActivityDates(db: Db, userId: string, dates: readonly string[], tz?: string): Promise<void> {
  if (dates.length === 0) return
  const zone = tz ?? await userZoneTz(db, userId)
  await markZoneMinutesStale(db, userId, dates.flatMap(zoneDaysOfActivityDate), zone)
}

/** When the current zone-minutes rule took effect (#3851: a heart-rate gap inside a workout or
 *  activity window counts up to 5½ min). A cached row computed before it holds the old split, so a
 *  day still inside HR retention is recomputed once and restamped; one past retention is the frozen
 *  record and is served as stored. Moving this forward rebuilds every cached day in retention once,
 *  so it moves only with a change to how a day's zone seconds are counted (#3850).
 *
 *  It must not be earlier than the deploy of the release that ships the rule: a row the old build
 *  caches after this instant would be trusted for good. So it is set a little late, on purpose: until
 *  it passes, a past day is recomputed on every read (the cold path, slower, never wrong). If the
 *  release that carries #3851 deploys after this instant, move it to that deploy first. */
export const ZONE_RULE_EFFECTIVE_AT = new Date('2026-11-20T00:00:00Z')

/** Range of daily zone-seconds with reconcile-on-read caching. `today` (user-local) is always
 *  recomputed (partial day). A cached past day is trusted only when its stamped profile matches the
 *  caller's and it was computed under the current rule (`ZONE_RULE_EFFECTIVE_AT`) — otherwise it is
 *  recomputed for days still inside HR retention, else served as-is (frozen record). Missing/stale days are computed concurrently.
 *  A recompute is written back only over the row version this read loaded (#3862), and never for a
 *  day past retention (`zoneRetentionCutoff`, which already counts the partly pruned day as past). */
export async function getZoneMinutesRange(
  db: Db, userId: string, fromDay: string, toDay: string, tz: string,
  profile: { maxHr: number; restingHr: number },
): Promise<DayZoneSeconds[]> {
  const today = formatInTimeZone(new Date(), tz, 'yyyy-MM-dd')
  const retentionCutoff = zoneRetentionCutoff(today)
  // `stamp` is `computed_at` exactly as stored (microseconds), for the conditional write-back below.
  const cached = await db.select({
    ...getTableColumns(s.dailyZoneMinutes),
    stamp: sql<string>`${s.dailyZoneMinutes.computedAt}::text`,
  }).from(s.dailyZoneMinutes).where(and(
    eq(s.dailyZoneMinutes.userId, userId),
    gte(s.dailyZoneMinutes.day, fromDay),
    lte(s.dailyZoneMinutes.day, toDay),
  ))
  const byDay = new Map(cached.map(r => [r.day, r]))

  const profileMatches = (row: { maxHr: number | null; restingHr: number | null }) =>
    row.maxHr === profile.maxHr && row.restingHr === profile.restingHr
  // #3850: a row computed before the current gap rule was split under the old one, so it is stale
  // the same way a drifted profile is.
  const ruleCurrent = (row: { computedAt: Date }) => row.computedAt.getTime() >= ZONE_RULE_EFFECTIVE_AT.getTime()

  const days = eachDay(fromDay, toDay)
  // Resolve each day concurrently (the cold path was a serial round-trip per day — C-5 perf face).
  const out = await Promise.all(days.map(async (day): Promise<DayZoneSeconds | null> => {
    const row = byDay.get(day)
    if (row && day !== today) {
      const cachedSeconds: DayZoneSeconds['seconds'] = [row.zone1Sec, row.zone2Sec, row.zone3Sec, row.zone4Sec, row.zone5Sec]
      // Trust the cache unless the profile drifted AND the day is still recomputable from HR. An
      // all-zero row may be one cached before a day without heart rate read as missing (#2985), so
      // it is checked again while the HR is still there. Past retention there is nothing left to
      // check it against, and a day with no heart rate has no minutes to count, so it reads as
      // missing at any age (#3801), never as a real zero. The row itself is left as it is.
      const allZero = cachedSeconds.every(v => v === 0)
      if (allZero && day < retentionCutoff) return null
      if (((profileMatches(row) && ruleCurrent(row)) || day < retentionCutoff) && !allZero) {
        return { day, seconds: cachedSeconds }
      }
    }
    const seconds = await computeDayZoneSeconds(db, userId, day, tz, profile)
    // No heart rate: the day is left out, so a reader sees it missing (a week needing all seven
    // days drops out). Not cached, so HR that lands later is read on the next call.
    if (seconds == null) return null
    // Cache past days inside retention only: today is partial and re-derived each read, and a day
    // past retention has lost some or all of its heart rate, so its split must never be stamped as
    // final (#3862 item 2). Stamp the profile so a later read under a drifted profile recomputes.
    if (day !== today && day >= retentionCutoff) {
      const cols = {
        zone1Sec: Math.round(seconds[0]), zone2Sec: Math.round(seconds[1]), zone3Sec: Math.round(seconds[2]),
        zone4Sec: Math.round(seconds[3]), zone5Sec: Math.round(seconds[4]),
        maxHr: profile.maxHr, restingHr: profile.restingHr,
      }
      // #3862: write back only over the row this read loaded. A writer that marked the day stale since
      // then changed `computed_at` (or inserted the row), so this read's value, from windows loaded
      // before that write, is dropped and the next read recomputes.
      const insert = db.insert(s.dailyZoneMinutes).values({ userId, day, ...cols })
      if (row) {
        await insert.onConflictDoUpdate({
          target: [s.dailyZoneMinutes.userId, s.dailyZoneMinutes.day],
          set: { ...cols, computedAt: new Date() },
          setWhere: sql`${s.dailyZoneMinutes.computedAt} = ${row.stamp}::timestamptz`,
        })
      } else {
        await insert.onConflictDoNothing()
      }
    }
    return { day, seconds }
  }))
  return out.filter((d): d is DayZoneSeconds => d != null)
}

// Throttled retention prune (review H-1/G-6, Design-notes Lever R) — the only prior gap where a
// bounded sample series had NO retention bound (its sibling oura_heartrate prunes at 180d). 90 days
// keeps a whole training block re-analysable with better rest-window logic before thinning. Safe
// because the sole reader (hr-data:26) recomputes workout_hrv_ms, which Lever W now snapshots into
// workout_hr_stats — so a pruned beat older than 90d costs nothing the recap still needs.
let lastRrIntervalsPrune = 0
const RR_PRUNE_THROTTLE_MS = 24 * 60 * 60 * 1000

export async function insertRrIntervals(db: Db, userId: string, rows: { at: Date; rrMs: number }[]) {
  if (rows.length === 0) return
  await db.insert(s.rrIntervals)
    .values(rows.map(r => ({ userId, at: r.at, rrMs: r.rrMs })))
    .onConflictDoNothing()

  const now = Date.now()
  if (shouldPrune(lastRrIntervalsPrune, now, RR_PRUNE_THROTTLE_MS)) {
    lastRrIntervalsPrune = now
    pruneRrIntervals(db).catch(err => recordPruneFailure(db, 'rr_intervals', err))
  }
}

/** Delete beat intervals past `RR_RETENTION_DAYS`. */
export async function pruneRrIntervals(db: Db | Tx): Promise<void> {
  await db.execute(sql`DELETE FROM rr_intervals WHERE at < now() - (${RR_RETENTION_DAYS} || ' days')::interval`)
}

export async function getRrForWindow(db: Db, userId: string, from: Date, to: Date) {
  return db
    .select({ at: s.rrIntervals.at, rrMs: s.rrIntervals.rrMs })
    .from(s.rrIntervals)
    .where(and(
      eq(s.rrIntervals.userId, userId),
      gte(s.rrIntervals.at, from),
      lte(s.rrIntervals.at, to),
    ))
    .orderBy(asc(s.rrIntervals.at))
}

// ── D5 — own daytime-HRV model (migration 145) ────────────────────────────────

export async function getDaytimeHrvModel(db: Db, userId: string): Promise<DaytimeHrvModelRow | null> {
  const [row] = await db
    .select({
      intercept: s.ouraDaytimeHrvModel.intercept,
      hrCoef: s.ouraDaytimeHrvModel.hrCoef,
      tempCoef: s.ouraDaytimeHrvModel.tempCoef,
      residualStd: s.ouraDaytimeHrvModel.residualStd,
      nSamples: s.ouraDaytimeHrvModel.nSamples,
      fittedAt: s.ouraDaytimeHrvModel.fittedAt,
    })
    .from(s.ouraDaytimeHrvModel)
    .where(eq(s.ouraDaytimeHrvModel.userId, userId))
  return row ?? null
}

export async function upsertDaytimeHrvModel(db: Db, userId: string, model: {
  intercept: number; hrCoef: number; tempCoef: number; residualStd: number; nSamples: number
}): Promise<void> {
  await db.insert(s.ouraDaytimeHrvModel)
    .values({ userId, ...model, fittedAt: new Date() })
    .onConflictDoUpdate({
      target: s.ouraDaytimeHrvModel.userId,
      set: { intercept: model.intercept, hrCoef: model.hrCoef, tempCoef: model.tempCoef, residualStd: model.residualStd, nSamples: model.nSamples, fittedAt: new Date() },
    })
}

// ── Per-workout HR summary snapshot (migration 135, review H-3 / Lever W) ─────────

/** Persist a workout's durable HR summary. COALESCE upsert (`hrr1_best` excepted) gated on readings_count: a partial early
 *  compute (fewer readings — e.g. a recap opened mid-drain) never clobbers a later fuller one, and a
 *  later compute that gained a value (rr arrived, so workout_hrv_ms goes non-null) fills the gap
 *  without wiping fields it lost. */
export async function upsertWorkoutHrStats(db: Db, userId: string, sessionId: string, stats: WorkoutHrStatsInput): Promise<void> {
  // #3775: the density verdict is stored with the stats, not only at the 180-day prune, so a recap
  // and anything downstream can tell a strap workout from a sparse one. Judged by the same query and
  // rule the calorie gate reads live (`workoutHrSpanSql`, `workoutHrSpanVerdict`), so storing it
  // changes no calorie figure: at the moment it is written it equals what the gate would decide.
  // It rides the fuller-wins guard below, so a later, fuller compute (late Oura Cloud heart rate,
  // `reattributeWorkoutsHrInWindow`) re-judges it and a partial one mid-prune never does.
  const [spanRow] = await db
    .select({ span: workoutHrSpanSql(userId) })
    .from(s.workoutSessions)
    .where(and(eq(s.workoutSessions.id, sessionId), eq(s.workoutSessions.userId, userId), isNotNull(s.workoutSessions.completedAt)))
    .limit(1)
  const hrDense = workoutHrSpanVerdict(spanRow?.span ?? null)
  await db.insert(s.workoutHrStats)
    .values({
      workoutSessionId: sessionId,
      userId,
      ...stats,
      hrDense,
      // `workout_hrv_ms` is the only integer HRV column in the schema — every sibling
      // (sleep_sessions.average_hrv_ms, oura_daily_derived.hrv_rmssd_ms, …) is doublePrecision.
      // rmssdFromRr returns Math.sqrt(mean), so the value arrives fractional and node-postgres
      // sends it as text: Postgres then rejects the WHOLE insert with `invalid input syntax for
      // type integer: "38.42156862745098"`. Caught by the caller's fire-and-forget .catch, so the
      // recap rendered fine and the table stayed at 0 rows for every session ever logged while its
      // sibling set_hr_stats — same block, same call site, but with no HRV column — reached 582.
      workoutHrvMs: stats.workoutHrvMs == null ? null : Math.round(stats.workoutHrvMs),
    })
    .onConflictDoUpdate({
      target: s.workoutHrStats.workoutSessionId,
      set: {
        avgBpm:        sql`COALESCE(excluded.avg_bpm, ${s.workoutHrStats.avgBpm})`,
        peakBpm:       sql`COALESCE(excluded.peak_bpm, ${s.workoutHrStats.peakBpm})`,
        // Written as computed, like set_hr_stats.hrr1_bpm (#2457): since #2601 null means "no set had
        // dense HR", and under COALESCE the nearest-reading value an older rule stored could never clear.
        hrr1Best:      sql`excluded.hrr1_best`,
        workoutHrvMs:  sql`COALESCE(excluded.workout_hrv_ms, ${s.workoutHrStats.workoutHrvMs})`,
        readingsCount: sql`GREATEST(excluded.readings_count, ${s.workoutHrStats.readingsCount})`,
        source:        sql`COALESCE(excluded.source, ${s.workoutHrStats.source})`,
        // Nothing to judge (no reading inside the session itself) keeps what is stored.
        hrDense:       sql`COALESCE(excluded.hr_dense, ${s.workoutHrStats.hrDense})`,
        computedAt:    new Date(),
      },
      setWhere: sql`excluded.readings_count >= ${s.workoutHrStats.readingsCount}`,
    })
}

/**
 * Average BPM for many sessions at once, as a `sessionId → avgBpm` map (Q-421).
 *
 * The energy path estimates a whole 14-day window in one pass, so the per-session
 * `getWorkoutHrStats` above would be N queries on a route that already runs a lot of them. Sessions
 * with no snapshot, or a snapshot whose `avg_bpm` is null, are simply absent from the map — the
 * caller falls back to the MET estimate for those, which is 36 of the owner's 78 sessions.
 *
 * So is a session whose heart rate was too sparse to average (#3078), but only where #2437 already
 * holds a source to the density rule: a session whose every in-window reading comes from a
 * `DENSITY_GATED_HR_SOURCES` source (Health Connect, Apple Health, Oura Cloud) must pass `isDenseHrSpan` (two
 * readings at least, no gap over `HR_DENSE_MAX_GAP_MS`) between its start and end. A session with
 * any reading from the ring's BLE or the strap keeps its average, as before; Oura Cloud is gated
 * since #3114, so an Oura-app workout's dense 5-second series keeps its average and a scattered
 * Oura-only session falls back to METs. Checked here, when the
 * estimate is made, so a snapshot computed before the rule is held to it too. A stored verdict
 * (`hr_dense`) decides instead of the live series from the moment it is written: by
 * `upsertWorkoutHrStats` with every snapshot write (#3775), or by `freezeWorkoutHrDensity` just
 * before the prune (#3150), so a sparse gated session stays on METs after its heart rate is gone.
 * It is re-judged only by a write that passes the fuller-wins guard, so a series edited or deduped
 * to fewer readings keeps the fuller series' verdict until then (#3839). A session
 * with neither (no reading ever, or pruned before the freeze existed) keeps its snapshot. Every
 * calorie surface reads `avg_bpm` through here, so the gate is in one place.
 */
export async function getAvgBpmBySession(db: Db, userId: string, sessionIds: string[]): Promise<Map<string, number>> {
  if (sessionIds.length === 0) return new Map()
  const rows = await db
    .select({
      id: s.workoutHrStats.workoutSessionId, avgBpm: s.workoutHrStats.avgBpm, completedAt: s.workoutSessions.completedAt,
      hrDense: s.workoutHrStats.hrDense, span: workoutHrSpanSql(userId),
    })
    .from(s.workoutHrStats)
    .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.workoutHrStats.workoutSessionId))
    .where(and(
      eq(s.workoutHrStats.userId, userId),
      inArray(s.workoutHrStats.workoutSessionId, sessionIds),
      // #3793 ②: the filter below discards these rows anyway, so leave them out here and the
      // correlated span subquery is never run for them. Same result, fewer series judged.
      isNotNull(s.workoutHrStats.avgBpm),
      isNotNull(s.workoutSessions.completedAt),
      // #3822: a deleted workout costs nothing, even when a caller passes its id (the energy route).
      isNull(s.workoutSessions.deletedAt),
    ))
  // A frozen verdict wins: it was taken over the whole series, and what is left mid-prune is a part.
  // Nothing to judge, live or frozen: the snapshot stands.
  const usable = (r: (typeof rows)[number]) =>
    r.avgBpm != null && r.completedAt != null && (r.hrDense ?? workoutHrSpanVerdict(r.span) ?? true)
  return new Map(rows.filter(usable).map(r => [r.id, r.avgBpm as number]))
}

/** A workout's own heart-rate series, start to end without the pads: how many readings, how many
 *  from a source #2437 does not gate, and the longest gap between consecutive ones. Correlated on
 *  `workout_sessions`; `userId` is a bound id or the session's own `user_id` column. The calorie gate
 *  and the prune-time freeze both read this one query (#3150). */
/** Exported for `repeat-reads-unchanged-3793.test.ts`, which runs the calorie gate's previous query. */
export function workoutHrSpanSql(userId: string | SQLWrapper): SQL<WorkoutHrSpan | null> {
  const gated = sql.join([...DENSITY_GATED_HR_SOURCES].map(g => sql`${g}`), sql`, `)
  return sql<WorkoutHrSpan | null>`(
    SELECT json_build_object('n', count(*), 'ungated', count(*) FILTER (WHERE g.source IS NULL OR g.source NOT IN (${gated})), 'max_gap_ms', max(g.gap_ms)) FROM (
      SELECT r.source, extract(epoch FROM r.timestamp - lag(r.timestamp) OVER (ORDER BY r.timestamp)) * 1000 AS gap_ms
      FROM ${s.ouraHeartrate} r
      WHERE r.user_id = ${userId}
        AND r.timestamp >= ${s.workoutSessions.startedAt} AND r.timestamp <= ${s.workoutSessions.completedAt}
    ) g)`
}

/** The calorie gate's verdict on one series (#3078) lives in `@trainingai/shared/workout/workout-hr-density`
 *  (#3775), so the recap's per-set gate reads the same rule. Re-exported for the callers here. */
export { workoutHrSpanVerdict }

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/** Store `hr_dense` for every snapshot whose session has a reading older than `cutoff`, which the
 *  prune is about to delete (#3150). Only where none is stored: the first prune to reach a session
 *  sees its whole series (any earlier deletion of it would have frozen it then), and a later one
 *  would judge only what is left. Returns how many verdicts it stored. */
export async function freezeWorkoutHrDensity(tx: Db | Tx, cutoff: SQL): Promise<number> {
  const rows = await tx
    .select({ id: s.workoutHrStats.workoutSessionId, userId: s.workoutSessions.userId, span: workoutHrSpanSql(s.workoutSessions.userId) })
    .from(s.workoutHrStats)
    .innerJoin(s.workoutSessions, eq(s.workoutSessions.id, s.workoutHrStats.workoutSessionId))
    .where(and(
      isNull(s.workoutHrStats.hrDense),
      isNotNull(s.workoutSessions.completedAt),
      sql`${s.workoutSessions.startedAt} < ${cutoff}`,
      sql`EXISTS (SELECT 1 FROM ${s.ouraHeartrate} r WHERE r.user_id = ${s.workoutSessions.userId}
            AND r.timestamp >= ${s.workoutSessions.startedAt} AND r.timestamp <= ${s.workoutSessions.completedAt}
            AND r.timestamp < ${cutoff})`,
    ))
  // #5124: the account rows before the first verdict is written, in id order. The prune then deletes heart
  // rate, which an account deletion's cascade may already hold while it waits for these verdict rows.
  // Bounded like every other writer's: past `lockWait` this pass fails and the next interval runs it again.
  if (rows.length > 0) {
    await withBoundedLockWait(tx as Db, async () => {
      await tx.select({ id: s.users.id }).from(s.users)
        .where(inArray(s.users.id, [...new Set(rows.map(r => r.userId))]))
        .orderBy(s.users.id).for('key share')
    })
  }
  let stored = 0
  for (const verdict of [true, false]) {
    const ids = rows.filter(r => workoutHrSpanVerdict(r.span) === verdict).map(r => r.id)
    if (ids.length === 0) continue
    await tx.update(s.workoutHrStats).set({ hrDense: verdict })
      .where(and(inArray(s.workoutHrStats.workoutSessionId, ids), isNull(s.workoutHrStats.hrDense)))
    stored += ids.length
  }
  return stored
}

export async function getWorkoutHrStats(db: Db, userId: string, sessionId: string): Promise<WorkoutHrStatsRow | null> {
  const [row] = await db
    .select({
      avgBpm: s.workoutHrStats.avgBpm, peakBpm: s.workoutHrStats.peakBpm, hrr1Best: s.workoutHrStats.hrr1Best,
      workoutHrvMs: s.workoutHrStats.workoutHrvMs, readingsCount: s.workoutHrStats.readingsCount,
      source: s.workoutHrStats.source, computedAt: s.workoutHrStats.computedAt,
    })
    .from(s.workoutHrStats)
    .where(and(eq(s.workoutHrStats.userId, userId), eq(s.workoutHrStats.workoutSessionId, sessionId), workoutHrStatsIsLive))
    .limit(1)
  return row ?? null
}

/** The density verdict for one completed session (#3775), decided as the calorie gate decides it:
 *  the stored `hr_dense` when there is one, else the live series. `null` when there is nothing to
 *  judge (no snapshot and no reading inside the session). The recap reads it to decide whether
 *  per-set heart rate and one-minute recovery are shown. */
export async function getWorkoutHrDensity(db: Db, userId: string, sessionId: string): Promise<boolean | null> {
  const [row] = await db
    .select({ stored: s.workoutHrStats.hrDense, span: workoutHrSpanSql(userId) })
    .from(s.workoutSessions)
    .leftJoin(s.workoutHrStats, eq(s.workoutHrStats.workoutSessionId, s.workoutSessions.id))
    .where(and(
      eq(s.workoutSessions.id, sessionId), eq(s.workoutSessions.userId, userId),
      isNotNull(s.workoutSessions.completedAt), isNull(s.workoutSessions.deletedAt),
    ))
    .limit(1)
  if (!row) return null
  return row.stored ?? workoutHrSpanVerdict(row.span)
}

/** Completed sessions (inside the retention window) that still have no *usable* snapshot — the
 *  Lever W backfill work-list. Ordered oldest-first so a bounded admin pass drains the ones nearest
 *  the 180d prune edge first.
 *
 *  Coverage-aware (Q-11 Defect B): a snapshot row with `readingsCount = 0` also counts as missing.
 *  Without this, a completion-time compute that runs before the HR data has landed (the ring drains
 *  later; see app/api/complete-workout/route.ts) would persist an empty snapshot and permanently
 *  remove the session from this list — the fuller-wins upsert protects the *values* from a partial
 *  write, but a plain existence check doesn't protect the *work-list* from one. */
/**
 * LA-150 — a session that ENDED before the first heart-rate reading exists can never acquire one,
 * so it is not pending work.
 *
 * Both work lists below floored their scan at a flat retention window (180 days). `oura_heartrate`
 * is younger than its own retention window — it starts 2026-06-22 — so every session between the
 * retention floor and that date matched forever. Measured in production 2026-09-26: the per-set
 * list held **33 pending, 33 of them unfillable**, and the whole-session list **36 pending, 34
 * unfillable and 2 real**. Every run reported the same count and filled nothing, which is
 * indistinguishable from a broken backfill — the device agent hit exactly that on 2026-09-24 and
 * reasonably asked whether the raw samples had been pruned.
 *
 * `completed_at`, not `started_at`: a session that began ten minutes before the first reading but
 * ran across it is still fillable, and flooring on the start would discard it.
 *
 * A NULL from this subquery — no heart-rate rows at all — makes the comparison NULL and excludes
 * every session, which is the right answer and needs no special case.
 *
 * **Not fixed by writing a sentinel row** for the unfillable sessions: the coverage-aware
 * `readings_count = 0` predicate exists because empty rows used to hide real gaps (Q-11 Defect B),
 * and a sentinel under another name walks straight back into it.
 */
const completedAfterFirstHeartrateReading = (userId: string) =>
  sql`${s.workoutSessions.completedAt} >= (SELECT MIN(${s.ouraHeartrate.timestamp}) FROM ${s.ouraHeartrate} WHERE ${s.ouraHeartrate.userId} = ${userId})`

export async function listSessionsMissingHrStats(db: Db, userId: string, since: Date, limit: number) {
  return db
    .select({ id: s.workoutSessions.id, startedAt: s.workoutSessions.startedAt, completedAt: s.workoutSessions.completedAt })
    .from(s.workoutSessions)
    .leftJoin(s.workoutHrStats, eq(s.workoutHrStats.workoutSessionId, s.workoutSessions.id))
    .where(and(
      eq(s.workoutSessions.userId, userId),
      isNotNull(s.workoutSessions.completedAt),
      isNull(s.workoutSessions.deletedAt),
      gte(s.workoutSessions.startedAt, since),
      completedAfterFirstHeartrateReading(userId),
      or(
        isNull(s.workoutHrStats.workoutSessionId),
        eq(s.workoutHrStats.readingsCount, 0),
      ),
    ))
    .orderBy(asc(s.workoutSessions.startedAt))
    .limit(limit)
}

/**
 * Completed sessions whose heart-rate window (`computeWorkoutHr`: start − pad … end + pad) overlaps
 * `[from, to]` — the work-list for re-attributing workouts after heart rate lands late (#3078). The
 * Oura Cloud feed uploads in batches, often hours after a workout was completed and its stats were
 * computed, and the coverage-aware lists above only re-list a session with no usable snapshot, so a
 * thin early compute was never refreshed. Oldest first, at most `limit`: a session's HRR rest bar
 * reads the sessions before it, so those are refreshed first.
 */
export async function listCompletedSessionsOverlapping(db: Db, userId: string, from: Date, to: Date, limit: number) {
  return db
    .select({ id: s.workoutSessions.id, startedAt: s.workoutSessions.startedAt, completedAt: s.workoutSessions.completedAt })
    .from(s.workoutSessions)
    .where(and(
      eq(s.workoutSessions.userId, userId),
      isNotNull(s.workoutSessions.completedAt),
      isNull(s.workoutSessions.deletedAt),
      lte(s.workoutSessions.startedAt, new Date(to.getTime() + WORKOUT_HR_PAD_MS)),
      gte(s.workoutSessions.completedAt, new Date(from.getTime() - WORKOUT_HR_PAD_MS)),
    ))
    .orderBy(asc(s.workoutSessions.startedAt))
    .limit(limit)
}

// ── Per-SET HR metric snapshot (migration 139, plan 2026-07-21-per-set-hr-metrics) ─────────

/** The logged sets of a session with the identity + prescription dimensions the per-set HR formula
 *  needs (exercise identity, phase, actual/planned %1RM, rest, per-set timing). */
// Q-155. `userId` is REQUIRED, and it was not always: this took a session id and constrained
// ownership nowhere — no predicate, no join condition, no pre-check. It was safe only because its
// one caller happened to pass an id from a user-scoped query, which is a property of the caller and
// not of this function. Its siblings (`getSetHrStatsForSession`, `upsertSetHrStats`) already took
// `userId`, so this was the odd one out rather than a considered exemption.
//
// This is the class `scripts/check-repository-user-scoping.js` is structurally blind to — that check
// catches a method that TAKES `userId` and never uses it; nothing catches one that never asked.
export async function getSetDetailsForSession(db: Db, userId: string, workoutSessionId: string): Promise<RichSetMarker[]> {
  const rows = await db
    .select({
      setLogId:       s.setLogs.id,
      exerciseLogId:  s.exerciseLogs.id,
      exerciseId:     s.exerciseLogs.exerciseId,
      exerciseName:   s.exerciseLogs.exerciseName,
      setNumber:      s.setLogs.setNumber,
      phaseType:      s.workoutSessions.phaseType,
      intensityPct:   s.setLogs.intensityPct,
      plannedPct:     s.setLogs.plannedPct,
      plannedReps:    s.setLogs.plannedReps,
      restTakenSec:   s.setLogs.restTimeSec,
      plannedRestSec: s.setLogs.plannedRestSec,
      setStartMs:     s.setLogs.setStartMs,
      setEndMs:       s.setLogs.setEndMs,
      updatedAt:      s.setLogs.updatedAt,
    })
    .from(s.setLogs)
    .innerJoin(s.exerciseLogs, eq(s.setLogs.exerciseLogId, s.exerciseLogs.id))
    .innerJoin(s.workoutSessions, eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id))
    .where(and(
      eq(s.exerciseLogs.workoutSessionId, workoutSessionId),
      eq(s.workoutSessions.userId, userId),
      isNull(s.setLogs.deletedAt),
      isNull(s.exerciseLogs.deletedAt),
    ))
    .orderBy(asc(s.setLogs.updatedAt))
  return rows.map(r => ({
    setLogId:       r.setLogId,
    exerciseLogId:  r.exerciseLogId,
    exerciseId:     r.exerciseId,
    exerciseName:   r.exerciseName,
    setNumber:      r.setNumber,
    phaseType:      r.phaseType,
    intensityPct:   r.intensityPct,
    plannedPct:     r.plannedPct,
    plannedReps:    r.plannedReps,
    restTakenSec:   r.restTakenSec,
    plannedRestSec: r.plannedRestSec,
    setStartMs:     r.setStartMs,
    setEndMs:       r.setEndMs,
    loggedAt:       r.setEndMs != null ? new Date(r.setEndMs) : r.updatedAt,
  }))
}

/** Batch persist per-set HR snapshots. COALESCE upsert gated on readings_count, exactly like
 *  workout_hr_stats: a partial early recompute (recap opened mid-drain) never clobbers a later fuller
 *  one; a later fuller compute that gained a value fills the gap without wiping fields it lost.
 *  `hrr1_bpm` and `rest_adequate` are the exception: written as computed, so null can clear (#2457). */
export async function upsertSetHrStats(db: Db, userId: string, workoutSessionId: string, rows: SetHrRow[]): Promise<void> {
  if (!rows.length) return
  // Conflict target is `set_log_id`, so a batch naming one set twice rejects every set in the
  // workout (21000). The arm is COALESCE gated on `readings_count >=`, so the collapse mirrors it:
  // the fuller compute survives, later wins a tie. Plain last-wins would let a partial recompute
  // beat a fuller sibling — the exact clobber this function's setWhere exists to prevent.
  const collapsed = collapseOnConflict(rows, r => r.setLogId, (existing, incoming) =>
    incoming.readingsCount >= existing.readingsCount ? incoming : existing)
  await db.insert(s.setHrStats)
    .values(collapsed.map(r => ({
      setLogId: r.setLogId, userId, workoutSessionId,
      exerciseLogId: r.exerciseLogId, exerciseId: r.exerciseId, exerciseName: r.exerciseName,
      phaseType: r.phaseType, setNumber: r.setNumber,
      intensityPct: r.intensityPct, plannedPct: r.plannedPct, plannedReps: r.plannedReps,
      restTakenSec: r.restTakenSec, plannedRestSec: r.plannedRestSec, loggedAt: r.loggedAt,
      peakBpm: r.peakBpm, avgBpm: r.avgBpm, bpmAtEnd: r.bpmAtEnd,
      drop30s: r.drop30s, drop60s: r.drop60s, drop90s: r.drop90s, drop120s: r.drop120s,
      troughBpm: r.troughBpm,
      secToPreset: r.secToPreset, recoveredPreset: r.recoveredPreset,
      secToResting: r.secToResting, recoveredResting: r.recoveredResting,
      pctHrrAtRestEnd: r.pctHrrAtRestEnd, secToHrr50: r.secToHrr50,
      hrr1Bpm: r.hrr1Bpm,
      restAdequate: r.restAdequate, readingsCount: r.readingsCount, coverageOk: r.coverageOk,
      source: r.source,
    })))
    .onConflictDoUpdate({
      target: s.setHrStats.setLogId,
      set: {
        peakBpm:         sql`COALESCE(excluded.peak_bpm, ${s.setHrStats.peakBpm})`,
        avgBpm:          sql`COALESCE(excluded.avg_bpm, ${s.setHrStats.avgBpm})`,
        bpmAtEnd:        sql`COALESCE(excluded.bpm_at_end, ${s.setHrStats.bpmAtEnd})`,
        // Written as computed (#2601), like hrr1_bpm below: the drop curve is now a dense-HR
        // measurement, and under COALESCE a ring set's old nearest-reading drop could never clear.
        drop30s:         sql`excluded.drop_30s`,
        drop60s:         sql`excluded.drop_60s`,
        drop90s:         sql`excluded.drop_90s`,
        drop120s:        sql`excluded.drop_120s`,
        troughBpm:       sql`COALESCE(excluded.trough_bpm, ${s.setHrStats.troughBpm})`,
        secToPreset:     sql`COALESCE(excluded.sec_to_preset, ${s.setHrStats.secToPreset})`,
        recoveredPreset: sql`COALESCE(excluded.recovered_preset, ${s.setHrStats.recoveredPreset})`,
        secToResting:    sql`COALESCE(excluded.sec_to_resting, ${s.setHrStats.secToResting})`,
        recoveredResting:sql`COALESCE(excluded.recovered_resting, ${s.setHrStats.recoveredResting})`,
        pctHrrAtRestEnd: sql`COALESCE(excluded.pct_hrr_at_rest_end, ${s.setHrStats.pctHrrAtRestEnd})`,
        secToHrr50:      sql`COALESCE(excluded.sec_to_hrr50, ${s.setHrStats.secToHrr50})`,
        // Written as computed, never COALESCEd (#2457). Both read the same dense-HR measurement, and
        // null is a real answer ("not measured"): under COALESCE a stale verdict from the older
        // nearest-reading rule — 132 ring verdicts and the shortcut-era `true`s in production —
        // could never clear. The `setWhere` gate below still keeps a sparser recompute from writing.
        hrr1Bpm:         sql`excluded.hrr1_bpm`,
        restAdequate:    sql`excluded.rest_adequate`,
        readingsCount:   sql`GREATEST(excluded.readings_count, ${s.setHrStats.readingsCount})`,
        coverageOk:      sql`(excluded.coverage_ok OR ${s.setHrStats.coverageOk})`,
        source:          sql`COALESCE(excluded.source, ${s.setHrStats.source})`,
        computedAt:      new Date(),
      },
      setWhere: sql`excluded.readings_count >= ${s.setHrStats.readingsCount}`,
    })
}

function toSetHrStatsRow(r: typeof s.setHrStats.$inferSelect): SetHrStatsRow {
  return {
    setLogId: r.setLogId, workoutSessionId: r.workoutSessionId,
    exerciseLogId: r.exerciseLogId, exerciseId: r.exerciseId, exerciseName: r.exerciseName,
    phaseType: r.phaseType, setNumber: r.setNumber,
    intensityPct: r.intensityPct, plannedPct: r.plannedPct, plannedReps: r.plannedReps,
    restTakenSec: r.restTakenSec, plannedRestSec: r.plannedRestSec, loggedAt: r.loggedAt,
    peakBpm: r.peakBpm, avgBpm: r.avgBpm, bpmAtEnd: r.bpmAtEnd,
    drop30s: r.drop30s, drop60s: r.drop60s, drop90s: r.drop90s, drop120s: r.drop120s,
    troughBpm: r.troughBpm,
    secToPreset: r.secToPreset, recoveredPreset: r.recoveredPreset,
    secToResting: r.secToResting, recoveredResting: r.recoveredResting,
    pctHrrAtRestEnd: r.pctHrrAtRestEnd, secToHrr50: r.secToHrr50,
    hrr1Bpm: r.hrr1Bpm,
    restAdequate: r.restAdequate, readingsCount: r.readingsCount, coverageOk: r.coverageOk,
    source: r.source,
    computedAt: r.computedAt,
  }
}

/**
 * #3822: the HR snapshots keep their rows when a workout, exercise or set is deleted — a delete is a
 * `deleted_at` tombstone, so the `ON DELETE CASCADE` on their keys never fires. Every reader of
 * `set_hr_stats` / `workout_hr_stats` that feeds a screen, the coach or a recompute keeps only rows
 * whose set, exercise log and workout session are all live, through these two conditions. They are
 * `EXISTS` on the primary keys, so they cost one index probe per row and need no join in the caller.
 * Exported for the raw-SQL readers' tests and for any new reader: use these, don't hand-roll a third.
 */
export const setHrStatsIsLive: SQL = sql`EXISTS (
  SELECT 1 FROM ${s.setLogs} sl
    JOIN ${s.exerciseLogs} el ON el.id = sl.exercise_log_id
    JOIN ${s.workoutSessions} ws ON ws.id = el.workout_session_id
   WHERE sl.id = ${s.setHrStats.setLogId}
     AND sl.deleted_at IS NULL AND el.deleted_at IS NULL AND ws.deleted_at IS NULL)`

/** #3822: a `workout_hr_stats` row whose workout session is live. See `setHrStatsIsLive`. */
export const workoutHrStatsIsLive: SQL = sql`EXISTS (
  SELECT 1 FROM ${s.workoutSessions} ws
   WHERE ws.id = ${s.workoutHrStats.workoutSessionId} AND ws.deleted_at IS NULL)`

export async function getSetHrStatsForSession(db: Db, userId: string, workoutSessionId: string): Promise<SetHrStatsRow[]> {
  const rows = await db.select().from(s.setHrStats)
    .where(and(eq(s.setHrStats.userId, userId), eq(s.setHrStats.workoutSessionId, workoutSessionId), setHrStatsIsLive))
    .orderBy(asc(s.setHrStats.loggedAt), asc(s.setHrStats.setNumber))
  return rows.map(toSetHrStatsRow)
}

/** All per-set HR rows for one exercise since `since`, oldest-first — the per-exercise trend feed.
 *  Matches by exercise id when available, falling back to the denormalised name so library-less
 *  exercises still trend. */
export async function getSetHrStatsForExercise(
  db: Db, userId: string,
  opts: { exerciseId?: string | null; exerciseName?: string; since: Date },
): Promise<SetHrStatsRow[]> {
  const idMatch = opts.exerciseId ? eq(s.setHrStats.exerciseId, opts.exerciseId) : undefined
  const nameMatch = opts.exerciseName ? eq(s.setHrStats.exerciseName, opts.exerciseName) : undefined
  const match = idMatch && nameMatch ? or(idMatch, nameMatch) : (idMatch ?? nameMatch)
  const rows = await db.select().from(s.setHrStats)
    .where(and(
      eq(s.setHrStats.userId, userId),
      gte(s.setHrStats.loggedAt, opts.since),
      match,
      setHrStatsIsLive,
    ))
    .orderBy(asc(s.setHrStats.loggedAt), asc(s.setHrStats.setNumber))
  return rows.map(toSetHrStatsRow)
}

/** All of a user's per-set HR rows since `since` (bounded), oldest-first — the cross-exercise feed the
 *  AI chat groups by exercise. Bounded to keep the tool payload sane. */
export async function getSetHrStatsSince(db: Db, userId: string, since: Date, limit = 5000): Promise<SetHrStatsRow[]> {
  const rows = await db.select().from(s.setHrStats)
    .where(and(eq(s.setHrStats.userId, userId), gte(s.setHrStats.loggedAt, since), setHrStatsIsLive))
    .orderBy(asc(s.setHrStats.loggedAt), asc(s.setHrStats.setNumber))
    .limit(limit)
  return rows.map(toSetHrStatsRow)
}

/** Every stored per-set row's HRR60 inputs — the work-list for the `hrr1_bpm` backfill (#2457),
 *  grouped by session by the caller so each session's HR window is fetched once. Oldest first.
 *  `setEndMs` is the set log's current `set_end_ms` (#3238), so the backfill anchors as the writer does. */
export async function listSetHrStatsForHrr1Backfill(db: Db, userId: string) {
  return db
    .select({
      setLogId: s.setHrStats.setLogId, workoutSessionId: s.setHrStats.workoutSessionId,
      loggedAt: s.setHrStats.loggedAt, setEndMs: s.setLogs.setEndMs, hrr1Bpm: s.setHrStats.hrr1Bpm, restAdequate: s.setHrStats.restAdequate,
      drop30s: s.setHrStats.drop30s, drop60s: s.setHrStats.drop60s, drop90s: s.setHrStats.drop90s, drop120s: s.setHrStats.drop120s,
    })
    .from(s.setHrStats)
    .innerJoin(s.setLogs, eq(s.setHrStats.setLogId, s.setLogs.id))
    // #3822: a deleted set is never read again, so re-measuring it is wasted work. No path restores one.
    .where(and(eq(s.setHrStats.userId, userId), setHrStatsIsLive))
    .orderBy(asc(s.setHrStats.loggedAt), asc(s.setHrStats.setLogId))
}

/**
 * Write re-measured `hrr1_bpm` / `rest_adequate` and the drop curve onto stored rows (#2457, #2601),
 * null included — a direct
 * SET, not the COALESCE upsert, because clearing a stale verdict is the purpose. One transaction:
 * every row is matched on its id AND the caller's user, and if the number of rows written differs
 * from the number asked for, the whole write rolls back and this throws. Returns the count written.
 */
export type SetHrr1Write = {
  setLogId: string; hrr1Bpm: number | null; restAdequate: boolean | null
  drop30s: number | null; drop60s: number | null; drop90s: number | null; drop120s: number | null
}

export async function writeSetHrr1(
  db: Db, userId: string,
  updates: readonly SetHrr1Write[],
): Promise<number> {
  if (!updates.length) return 0
  return db.transaction(async tx => {
    await lockAccountRow(tx as never, userId) // #5124
    let written = 0
    for (const u of updates) {
      const res = await tx.update(s.setHrStats)
        .set({
          hrr1Bpm: u.hrr1Bpm, restAdequate: u.restAdequate,
          // #2601: the drop curve under the same dense rule, null included.
          drop30s: u.drop30s, drop60s: u.drop60s, drop90s: u.drop90s, drop120s: u.drop120s,
        })
        .where(and(eq(s.setHrStats.setLogId, u.setLogId), eq(s.setHrStats.userId, userId)))
        .returning({ id: s.setHrStats.setLogId })
      written += res.length
    }
    if (written !== updates.length) {
      throw new Error(`writeSetHrr1: wrote ${written} rows, expected ${updates.length}; rolled back`)
    }
    return written
  })
}

/** Completed sessions (inside retention) that have logged sets but no *usable* per-set snapshot yet
 *  — the set-stats backfill work-list, oldest-first (drains the ones nearest the 180d prune edge
 *  first).
 *
 *  Coverage-aware (Q-11 Defect B): a session whose every existing row has `readingsCount = 0` also
 *  counts as missing, not just a session with zero rows. A completion-time compute (see
 *  app/api/complete-workout/route.ts) can run before the HR data has landed — the ring drains later
 *  — and its empty rows must not permanently remove the session from this list the way they used
 *  to: `upsertSetHrStats`'s fuller-wins upsert already protects the *values* from being clobbered by
 *  a later partial write, but this list is what decides whether a later, fuller compute is ever
 *  attempted at all. */
export async function listSessionsMissingSetHrStats(db: Db, userId: string, since: Date, limit: number) {
  return db
    .select({ id: s.workoutSessions.id, startedAt: s.workoutSessions.startedAt, completedAt: s.workoutSessions.completedAt })
    .from(s.workoutSessions)
    .innerJoin(s.exerciseLogs, and(eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id), isNull(s.exerciseLogs.deletedAt)))
    .innerJoin(s.setLogs, and(eq(s.setLogs.exerciseLogId, s.exerciseLogs.id), isNull(s.setLogs.deletedAt)))
    .leftJoin(s.setHrStats, eq(s.setHrStats.setLogId, s.setLogs.id))
    .where(and(
      eq(s.workoutSessions.userId, userId),
      isNotNull(s.workoutSessions.completedAt),
      isNull(s.workoutSessions.deletedAt),
      gte(s.workoutSessions.startedAt, since),
      completedAfterFirstHeartrateReading(userId),
    ))
    .groupBy(s.workoutSessions.id, s.workoutSessions.startedAt, s.workoutSessions.completedAt)
    .having(sql`COALESCE(MAX(${s.setHrStats.readingsCount}), 0) = 0`)
    .orderBy(asc(s.workoutSessions.startedAt))
    .limit(limit)
}

// ── Workouts ───────────────────────────────────────────────────────────────────

export async function getOuraWorkouts(db: Db, userId: string, opts: { unreviewed?: boolean; from?: string; to?: string; timezone?: string }) {
  // #3087: a workout deleted in the Oura app is tombstoned, and gone from every reader.
  const conditions = [eq(s.ouraWorkouts.userId, userId), isNull(s.ouraWorkouts.deletedAt)]
  if (opts.unreviewed) {
    conditions.push(eq(s.ouraWorkouts.reviewed, false))
    conditions.push(gte(s.ouraWorkouts.day, shiftDateStr(todayInTz(opts.timezone ?? DEFAULT_TZ), -30)))
  }
  if (opts.from) conditions.push(gte(s.ouraWorkouts.day, opts.from))
  if (opts.to) conditions.push(lte(s.ouraWorkouts.day, opts.to))
  const rows = await db.select().from(s.ouraWorkouts)
    .where(and(...conditions))
    .orderBy(desc(s.ouraWorkouts.day))
  return rows.map(r => ({
    id: r.id, day: r.day, activity: r.activity,
    startDatetime: r.startDatetime, endDatetime: r.endDatetime,
    calories: r.calories, distanceM: r.distanceM,
    intensity: r.intensity, source: r.source, reviewed: r.reviewed,
  }))
}

// ── HR Sync (workout sessions) ─────────────────────────────────────────────────

// Q-155. Same unscoped shape as `getSetDetailsForSession` above, and it needs the
// `workout_sessions` join added rather than just a predicate — the owner is not reachable from
// `set_logs`/`exercise_logs` alone, which is exactly why the scope was easy to omit.
export async function getSetTimestampsForSession(db: Db, userId: string, workoutSessionId: string) {
  const rows = await db
    .select({
      exerciseName: s.exerciseLogs.exerciseName,
      setNumber:    s.setLogs.setNumber,
      setStartMs:   s.setLogs.setStartMs,
      setEndMs:     s.setLogs.setEndMs,
      updatedAt:    s.setLogs.updatedAt,
    })
    .from(s.setLogs)
    .innerJoin(s.exerciseLogs, eq(s.setLogs.exerciseLogId, s.exerciseLogs.id))
    .innerJoin(s.workoutSessions, eq(s.exerciseLogs.workoutSessionId, s.workoutSessions.id))
    .where(and(
      eq(s.exerciseLogs.workoutSessionId, workoutSessionId),
      eq(s.workoutSessions.userId, userId),
      isNull(s.setLogs.deletedAt),
      isNull(s.exerciseLogs.deletedAt),
    ))
    .orderBy(asc(s.setLogs.updatedAt))
  return rows.map(r => ({
    exerciseName: r.exerciseName,
    setNumber:    r.setNumber,
    setStartMs:   r.setStartMs,
    setEndMs:     r.setEndMs,
    loggedAt:     r.setEndMs != null ? new Date(r.setEndMs) : r.updatedAt,
  }))
}

// Q-155. An unscoped UPDATE — the highest-severity of the three, because a read leaks and a write
// changes someone else's row. It has no production caller today, which is precisely why it could sit
// like this: nothing exercised it, so nothing was wrong yet.
export async function markHrSynced(db: Db, userId: string, workoutSessionId: string) {
  await db
    .update(s.workoutSessions)
    .set({ hrSyncedAt: new Date() })
    .where(and(eq(s.workoutSessions.id, workoutSessionId), eq(s.workoutSessions.userId, userId)))
  dropSessionHrr(userId)   // #4338: its heart rate was just written back
}

// No production caller today — only the adapter wrapper, the repository interface and a test. Kept
// rather than deleted because that test is real soft-delete coverage; fixed rather than left wrong
// because a window keyed to the owner's zone is what an eventual caller would inherit (LA-19).
export async function getUnsyncedHrSessionsForDay(db: Db, userId: string, day: string, timezone = DEFAULT_TZ) {
  const [y, m, d] = day.split('-').map(Number)
  const from = aestMidnight(y, m, d, timezone)
  const to   = new Date(from.getTime() + 24 * 60 * 60 * 1000)
  return db
    .select({
      id:          s.workoutSessions.id,
      startedAt:   s.workoutSessions.startedAt,
      completedAt: s.workoutSessions.completedAt,
    })
    .from(s.workoutSessions)
    .where(and(
      eq(s.workoutSessions.userId, userId),
      isNotNull(s.workoutSessions.completedAt),
      isNull(s.workoutSessions.hrSyncedAt),
      gte(s.workoutSessions.startedAt, from),
      lt(s.workoutSessions.startedAt, to),
      isNull(s.workoutSessions.deletedAt),
    ))
}

export async function getUnsyncedHrSessions(db: Db, userId: string, from: Date, to: Date) {
  return db
    .select({
      id:          s.workoutSessions.id,
      startedAt:   s.workoutSessions.startedAt,
      completedAt: s.workoutSessions.completedAt,
    })
    .from(s.workoutSessions)
    .where(and(
      eq(s.workoutSessions.userId, userId),
      isNotNull(s.workoutSessions.completedAt),
      isNull(s.workoutSessions.hrSyncedAt),
      gte(s.workoutSessions.startedAt, from),
      lt(s.workoutSessions.startedAt, to),
      isNull(s.workoutSessions.deletedAt),
    ))
}

export async function getWorkoutSessionById(db: Db, userId: string, id: string) {
  const [row] = await db
    .select({
      id:          s.workoutSessions.id,
      startedAt:   s.workoutSessions.startedAt,
      completedAt: s.workoutSessions.completedAt,
    })
    .from(s.workoutSessions)
    .where(and(eq(s.workoutSessions.id, id), eq(s.workoutSessions.userId, userId), isNull(s.workoutSessions.deletedAt)))
    .limit(1)
  return row ?? null
}

/** #5206: true for this user's workout that is deleted and was never finished. */
export async function isDeletedUnfinishedWorkout(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db
    .select({ id: s.workoutSessions.id })
    .from(s.workoutSessions)
    .where(and(
      eq(s.workoutSessions.id, id), eq(s.workoutSessions.userId, userId),
      isNotNull(s.workoutSessions.deletedAt), isNull(s.workoutSessions.completedAt),
    ))
    .limit(1)
  return rows.length > 0
}

// ── Oura BLE Phase 5 — per-night daily summary + rolling personal baselines ────

function summaryRowValues(userId: string, r: OuraDailySummaryRow) {
  return {
    userId,
    date:                r.date,
    sleepDurationHours:  r.sleepDurationHours,
    sleepEfficiency:     r.sleepEfficiency,
    deepSleepHours:      r.deepSleepHours,
    remSleepHours:       r.remSleepHours,
    restlessPeriods:     r.restlessPeriods,
    sleepLatencySec:     r.sleepLatencySec,
    hrvAvgMs:            r.hrvAvgMs,
    rhrLowBpm:           r.rhrLowBpm,
    rhrAvgBpm:           r.rhrAvgBpm,
    recoveryIndexHours:  r.recoveryIndexHours,
    tempMeanC:           r.tempMeanC,
    tempDevC:            r.tempDevC,
    metAvg:              r.metAvg,
    breathAvgRpm:        r.breathAvgRpm,
    hrvBaselineMeanX8:   r.hrvBaseline?.meanX8 ?? null,
    hrvBaselineDevX8:    r.hrvBaseline?.devX8 ?? null,
    rhrBaselineMeanX8:   r.rhrBaseline?.meanX8 ?? null,
    rhrBaselineDevX8:    r.rhrBaseline?.devX8 ?? null,
    tempBaselineMeanX8:  r.tempBaseline?.meanX8 ?? null,
    tempBaselineDevX8:   r.tempBaseline?.devX8 ?? null,
    sleepBaselineMeanX8: r.sleepBaseline?.meanX8 ?? null,
    sleepBaselineDevX8:  r.sleepBaseline?.devX8 ?? null,
    metBaselineMeanX8:   r.metBaseline?.meanX8 ?? null,
    metBaselineDevX8:    r.metBaseline?.devX8 ?? null,
    breathBaselineMeanX8: r.breathBaseline?.meanX8 ?? null,
    breathBaselineDevX8:  r.breathBaseline?.devX8 ?? null,
    nHistory:            r.nHistory,
  }
}

/** Full-history replace: delete every summary row and reinsert. Used by the redecode/full-recompute
 *  path only — the incremental windowed rollup uses upsertOuraDailySummary so it never deletes the
 *  older rows it deliberately didn't recompute.
 *
 *  Shaped like `replaceDaytimeStressBuckets` below, and for its reasons (Q-528). Three ways this
 *  used to lose a history it had no business touching, all reproduced against Postgres before they
 *  were fixed:
 *
 *  1. **The guard sat below the delete.** A full-history pass that assembled no nights — a narrow
 *     window, a decode that produced nothing — deleted every row and returned successfully. No
 *     error, no log. Returning before the delete is what makes "computed nothing" mean "change
 *     nothing" instead of "erase everything". **The trade, stated:** a user whose history genuinely
 *     should end up empty now keeps their stale rows, because this function can no longer tell that
 *     apart from a pass that failed to compute. Deliberately clearing a history is a separate act
 *     and wants its own path; inferring it from an empty argument is what made the wipe silent.
 *  2. **The delete and the insert were separate statements.** A rejected insert left the delete
 *     committed and the user with an empty table, so a bad row cost the whole history rather than
 *     itself. They share a transaction now, which also means a concurrent reader never sees the
 *     empty window between them.
 *  3. **The insert had no conflict arm** against the `(user_id, date)` UNIQUE, so one repeated day
 *     raised 23505 and rejected every row in the statement — Q-280's shape under a different
 *     SQLSTATE. Duplicates are collapsed last-wins, matching what a replace means. */
export async function replaceOuraDailySummary(db: Db, userId: string, rows: OuraDailySummaryRow[]): Promise<void> {
  // Before the delete, not after it: a pass that computed nothing must not erase what is stored.
  if (rows.length === 0) return
  const values = collapseOnConflict(rows.map(r => summaryRowValues(userId, r)), r => r.date)
  await db.transaction(async tx => {
    await lockAccountRowForReplace(tx as never, userId) // #5124, #5172
    await tx.delete(s.ouraDailySummary).where(eq(s.ouraDailySummary.userId, userId))
    await tx.insert(s.ouraDailySummary).values(values)
  })
}

/** Window-scoped upsert (on the unique (user_id, date)): rewrites only the given days in place,
 *  leaving every other persisted summary row — and its baseline checkpoint — untouched. The
 *  incremental rollup's write path (review C-1). */
export async function upsertOuraDailySummary(db: Db, userId: string, rows: OuraDailySummaryRow[]): Promise<void> {
  if (rows.length === 0) return
  for (const r of rows) {
    const values = summaryRowValues(userId, r)
    const { userId: _u, date: _d, ...updatable } = values
    await db.insert(s.ouraDailySummary).values(values).onConflictDoUpdate({
      target: [s.ouraDailySummary.userId, s.ouraDailySummary.date],
      set: { ...updatable, updatedAt: new Date() },
    })
  }
}

/** The EMA-fold checkpoint for the incremental rollup: the single most-recent summary row strictly
 *  before `date` (the night before the window). Returns null when none exists (new user / the window
 *  covers all history), in which case the fold replays cold from the window's first night. */
export async function getLatestOuraDailySummaryBefore(db: Db, userId: string, date: string): Promise<OuraDailySummaryRow | null> {
  const [r] = await db
    .select()
    .from(s.ouraDailySummary)
    .where(and(eq(s.ouraDailySummary.userId, userId), lt(s.ouraDailySummary.date, date)))
    .orderBy(desc(s.ouraDailySummary.date))
    .limit(1)
  if (!r) return null
  return {
    date: r.date,
    sleepDurationHours: r.sleepDurationHours, sleepEfficiency: r.sleepEfficiency,
    deepSleepHours: r.deepSleepHours, remSleepHours: r.remSleepHours,
    restlessPeriods: r.restlessPeriods, sleepLatencySec: r.sleepLatencySec,
    hrvAvgMs: r.hrvAvgMs, rhrLowBpm: r.rhrLowBpm, rhrAvgBpm: r.rhrAvgBpm,
    recoveryIndexHours: r.recoveryIndexHours, tempMeanC: r.tempMeanC, tempDevC: r.tempDevC,
    metAvg: r.metAvg, breathAvgRpm: r.breathAvgRpm,
    hrvBaseline:   r.hrvBaselineMeanX8   != null ? { meanX8: r.hrvBaselineMeanX8,   devX8: r.hrvBaselineDevX8   ?? 0 } : null,
    rhrBaseline:   r.rhrBaselineMeanX8   != null ? { meanX8: r.rhrBaselineMeanX8,   devX8: r.rhrBaselineDevX8   ?? 0 } : null,
    tempBaseline:  r.tempBaselineMeanX8  != null ? { meanX8: r.tempBaselineMeanX8,  devX8: r.tempBaselineDevX8  ?? 0 } : null,
    sleepBaseline: r.sleepBaselineMeanX8 != null ? { meanX8: r.sleepBaselineMeanX8, devX8: r.sleepBaselineDevX8 ?? 0 } : null,
    metBaseline:   r.metBaselineMeanX8   != null ? { meanX8: r.metBaselineMeanX8,   devX8: r.metBaselineDevX8   ?? 0 } : null,
    breathBaseline: r.breathBaselineMeanX8 != null ? { meanX8: r.breathBaselineMeanX8, devX8: r.breathBaselineDevX8 ?? 0 } : null,
    nHistory: r.nHistory,
  }
}

/**
 * #3075 stage 2. The recovery-index hours of each wake date's main Oura Cloud period, from its stored
 * 5-minute heart-rate series. Reads through `getOuraMainSleepPeriods`, so the period chosen is the
 * one whose HRV stands for the night, and a date with no main period or no usable series is absent.
 */
export async function getOuraCloudRecoveryIndexHours(
  db: Db, userId: string, dates: string[], tz: string,
): Promise<{ date: string; hours: number }[]> {
  const main = await getOuraMainSleepPeriods(db, userId, dates, tz)
  return main.flatMap(m => m.overnightRecoveryIndexHours != null ? [{ date: m.date, hours: m.overnightRecoveryIndexHours }] : [])
}

export async function getOuraCloudReadinessContributors(db: Db, userId: string, from: string, to: string) {
  const rows = await db
    .select({ date: s.ouraCloudDaily.date, readinessContributors: s.ouraCloudDaily.readinessContributors })
    .from(s.ouraCloudDaily)
    .where(and(eq(s.ouraCloudDaily.userId, userId), gte(s.ouraCloudDaily.date, from), lte(s.ouraCloudDaily.date, to)))
    .orderBy(asc(s.ouraCloudDaily.date))
  return rows.map(r => ({ date: r.date, readinessContributors: r.readinessContributors ?? null }))
}

export async function getOuraDailySummary(db: Db, userId: string, from: string, to: string): Promise<OuraDailySummaryRow[]> {
  const rows = await db
    .select()
    .from(s.ouraDailySummary)
    .where(and(eq(s.ouraDailySummary.userId, userId), gte(s.ouraDailySummary.date, from), lte(s.ouraDailySummary.date, to)))
    .orderBy(asc(s.ouraDailySummary.date))
  return rows.map(r => ({
    date:               r.date,
    sleepDurationHours: r.sleepDurationHours,
    sleepEfficiency:    r.sleepEfficiency,
    deepSleepHours:     r.deepSleepHours,
    remSleepHours:      r.remSleepHours,
    restlessPeriods:    r.restlessPeriods,
    sleepLatencySec:    r.sleepLatencySec,
    hrvAvgMs:           r.hrvAvgMs,
    rhrLowBpm:          r.rhrLowBpm,
    rhrAvgBpm:          r.rhrAvgBpm,
    recoveryIndexHours: r.recoveryIndexHours,
    tempMeanC:          r.tempMeanC,
    tempDevC:           r.tempDevC,
    metAvg:             r.metAvg,
    breathAvgRpm:       r.breathAvgRpm,
    hrvBaseline:   r.hrvBaselineMeanX8   != null ? { meanX8: r.hrvBaselineMeanX8,   devX8: r.hrvBaselineDevX8   ?? 0 } : null,
    rhrBaseline:   r.rhrBaselineMeanX8   != null ? { meanX8: r.rhrBaselineMeanX8,   devX8: r.rhrBaselineDevX8   ?? 0 } : null,
    tempBaseline:  r.tempBaselineMeanX8  != null ? { meanX8: r.tempBaselineMeanX8,  devX8: r.tempBaselineDevX8  ?? 0 } : null,
    sleepBaseline: r.sleepBaselineMeanX8 != null ? { meanX8: r.sleepBaselineMeanX8, devX8: r.sleepBaselineDevX8 ?? 0 } : null,
    metBaseline:   r.metBaselineMeanX8   != null ? { meanX8: r.metBaselineMeanX8,   devX8: r.metBaselineDevX8   ?? 0 } : null,
    breathBaseline: r.breathBaselineMeanX8 != null ? { meanX8: r.breathBaselineMeanX8, devX8: r.breathBaselineDevX8 ?? 0 } : null,
    nHistory: r.nHistory,
  }))
}

// ── oura_daily_derived (completed-form derived metrics, Sub-plan A) ──────────────────────

// patch key (camelCase) → DB column (snake_case). Controlled constant — safe to interpolate
// into the COALESCE expression via sql.raw. Every writable column of oura_daily_derived.
// Exported so the offline-sync push-branch field-coverage test can assert every derived column is
// carried in the backup payload (a new column added here without updating the pushMutations branch
// would otherwise never back up — the recurring "missed a column" bug class).
export const DERIVED_COLS: Record<keyof OuraDailyDerivedPatch, string> = {
  source: 'source', modelVersions: 'model_versions',
  sleepScore: 'sleep_score', sleepContributors: 'sleep_contributors',
  readinessScore: 'readiness_score', readinessContributors: 'readiness_contributors', readinessSource: 'readiness_source',
  activityScore: 'activity_score', activityContributors: 'activity_contributors',
  trainingLoadOts: 'training_load_ots', trainingLoadHigh: 'training_load_high', trainingLoadGate: 'training_load_gate',
  trainingLoadGridLen: 'training_load_grid_len', trainingLoadValidMin: 'training_load_valid_min',
  // LA-170. Server-only on the same terms as `acwr` below: absent from the device mirror, so a device
  // never sends it and the COALESCE leaves the route's stamp alone.
  trainingLoadEvaluatedAt: 'training_load_evaluated_at',
  // TN-64(a). Present here and in the pushMutations branch, so a device that sends it is honoured
  // and the `DERIVED_COLS` drift tripwire is satisfied — but deliberately absent from the DEVICE's
  // local mirror, because nothing there computes or reads it. A device therefore never sends it,
  // the COALESCE upsert leaves the server's value alone, and `applyDelta` ignores it on the way
  // down. The cost is that a device backup does not carry ACWR; that is acceptable for a DERIVED,
  // recomputable number in a way it would not be for a raw measurement.
  acwr: 'acwr',
  recoveryIndexHours: 'recovery_index_hours', nightHrvBaselineMs: 'night_hrv_baseline_ms',
  illnessFlag: 'illness_flag', illnessScore: 'illness_score', illnessBiomarkers: 'illness_biomarkers',
  daytimeStressScaled: 'daytime_stress_scaled', stressHighMinutes: 'stress_high_minutes', recoveryHighMinutes: 'recovery_high_minutes',
  chronicStressScore: 'chronic_stress_score', chronicStressContributors: 'chronic_stress_contributors', resilienceLevel: 'resilience_level',
  resilienceDailyStress: 'resilience_daily_stress', resilienceDailyRestorativeTime: 'resilience_daily_restorative_time',
  resilienceDailySleepRecovery: 'resilience_daily_sleep_recovery', resilienceGranular: 'resilience_granular', resilienceConfidence: 'resilience_confidence',
  daytimeStressCoverageMin: 'daytime_stress_coverage_min', chronicStressGranularNights: 'chronic_stress_granular_nights',
  // #2634. Server-only on the same terms as `acwr`: not in the device mirror, so a device never sends
  // them and the COALESCE leaves the rollup's value alone.
  stillRhrBpm: 'still_rhr_bpm', stillRhrCoverageMin: 'still_rhr_coverage_min',
  bdiDerived: 'bdi_derived',
  bodyComp: 'body_comp',
}

export async function upsertOuraDailyDerived(db: Db, userId: string, day: string, patch: OuraDailyDerivedPatch): Promise<void> {
  const keys = (Object.keys(DERIVED_COLS) as (keyof OuraDailyDerivedPatch)[]).filter(k => patch[k] !== undefined)
  // Only the provided fields are written; on conflict each keeps its existing value if the new
  // one is null (COALESCE), so a partial recompute never nulls a good value (master §4.1).
  const values: Record<string, unknown> = { userId, day }
  const set: Record<string, unknown> = { updatedAt: new Date(), computedAt: new Date() }
  for (const k of keys) {
    values[k] = patch[k]
    const col = DERIVED_COLS[k]
    // `model_versions` is a MAP of pillar → version, and COALESCE-replace is wrong for a map: a
    // writer stamping its own key replaces every other pillar's. That was live — `backfillBodyComp`
    // wrote `{bodyComp: …}` flat, erasing the readiness stamp on every day it touched, and readiness
    // survived only because it read the row first and spread the result back (two statements, so a
    // race, and it reads a value that may already be stale). Merging with `||` inside the same
    // statement makes a stamp additive by construction: each pillar writes only its own key, no
    // writer can clobber another, and no caller needs a read-merge. Q-273.
    set[k] = k === 'modelVersions'
      ? sql.raw(`COALESCE(oura_daily_derived.${col}, '{}'::jsonb) || COALESCE(excluded.${col}, '{}'::jsonb)`)
      : sql.raw(`COALESCE(excluded.${col}, oura_daily_derived.${col})`)
  }
  await db
    .insert(s.ouraDailyDerived)
    .values(values as typeof s.ouraDailyDerived.$inferInsert)
    .onConflictDoUpdate({ target: [s.ouraDailyDerived.userId, s.ouraDailyDerived.day], set })
}

/**
 * The columns a readiness clear nulls: the score, the illness radar's fields stored beside it
 * (#3086), and its provenance (#3872): the source label, the ACWR and the `readiness` key of
 * `model_versions`, which are written in the same persist. Shared by every statement that clears a
 * day's readiness, so none leaves a row claiming a score it no longer holds.
 */
export function readinessClearSet() {
  return {
    readinessScore: null, readinessContributors: null, illnessFlag: null, illnessScore: null, illnessBiomarkers: null,
    readinessSource: null, acwr: null,
    modelVersions: sql`${s.ouraDailyDerived.modelVersions} - 'readiness'`,
  }
}

/**
 * #3079. Nulls a day's stored Sleep Score and/or readiness when the night they were scored from has
 * changed or gone (an Oura revision or delete), and its Activity score when an import changes today's
 * movement (#5247). `upsertOuraDailyDerived` COALESCEs, so it can never
 * clear a column; this is the one statement that does, and only the named pillar's columns.
 * `updated_at` moves so the delta pull carries the nulls to the device (its apply writes every column
 * as sent), as `deleteManualSleepNight` does. Returns whether a row was changed.
 */
export async function clearNightDerivedScores(
  db: Db, userId: string, day: string, pillars: { sleep: boolean; readiness: boolean; activity?: boolean },
): Promise<boolean> {
  const set: Partial<typeof s.ouraDailyDerived.$inferInsert> = {}
  const present: SQL[] = []
  if (pillars.sleep) {
    Object.assign(set, { sleepScore: null, sleepContributors: null })
    present.push(isNotNull(s.ouraDailyDerived.sleepScore), isNotNull(s.ouraDailyDerived.sleepContributors))
  }
  if (pillars.activity) {
    set.activityScore = null
    present.push(isNotNull(s.ouraDailyDerived.activityScore))
  }
  if (pillars.readiness) {
    // #3086: the illness radar's fields are stored beside readiness from the same night inputs, so
    // they go with it: a re-scored day must not keep a flag from the night it no longer has.
    // #3872: and so does the score's provenance. The source label, the readiness model stamp and the
    // ACWR are written in the same persist as the score; left behind, the row claimed a score it no
    // longer held. Only the `readiness` key leaves `model_versions`: the other pillars' stamps, and a
    // `readinessNightRevisedAt` mark, are not this score's.
    Object.assign(set, readinessClearSet())
    present.push(
      isNotNull(s.ouraDailyDerived.readinessScore), isNotNull(s.ouraDailyDerived.readinessContributors),
      isNotNull(s.ouraDailyDerived.illnessFlag), isNotNull(s.ouraDailyDerived.illnessScore), isNotNull(s.ouraDailyDerived.illnessBiomarkers),
      isNotNull(s.ouraDailyDerived.readinessSource), isNotNull(s.ouraDailyDerived.acwr),
      sql`${s.ouraDailyDerived.modelVersions} ? 'readiness'`,
    )
  }
  if (present.length === 0) return false
  const rows = await db.update(s.ouraDailyDerived)
    .set({ ...set, updatedAt: new Date() })
    .where(and(eq(s.ouraDailyDerived.userId, userId), eq(s.ouraDailyDerived.day, day), or(...present)))
    .returning({ day: s.ouraDailyDerived.day })
  return rows.length > 0
}

export async function getOuraDailyDerived(db: Db, userId: string, from: string, to: string): Promise<OuraDailyDerivedRow[]> {
  const rows = await db
    .select()
    .from(s.ouraDailyDerived)
    .where(and(eq(s.ouraDailyDerived.userId, userId), gte(s.ouraDailyDerived.day, from), lte(s.ouraDailyDerived.day, to)))
    .orderBy(asc(s.ouraDailyDerived.day))
  return rows.map(r => ({
    day: r.day,
    source: r.source,
    modelVersions: r.modelVersions,
    sleepScore: r.sleepScore,
    sleepContributors: r.sleepContributors,
    readinessScore: r.readinessScore,
    readinessContributors: r.readinessContributors,
    readinessSource: r.readinessSource,
    activityScore: r.activityScore,
    activityContributors: r.activityContributors,
    trainingLoadOts: r.trainingLoadOts,
    acwr: r.acwr,
    trainingLoadHigh: r.trainingLoadHigh,
    trainingLoadGate: r.trainingLoadGate,
    trainingLoadGridLen: r.trainingLoadGridLen,
    trainingLoadValidMin: r.trainingLoadValidMin,
    trainingLoadEvaluatedAt: r.trainingLoadEvaluatedAt ?? null,
    recoveryIndexHours: r.recoveryIndexHours,
    nightHrvBaselineMs: r.nightHrvBaselineMs,
    illnessFlag: r.illnessFlag,
    illnessScore: r.illnessScore,
    illnessBiomarkers: r.illnessBiomarkers,
    daytimeStressScaled: r.daytimeStressScaled,
    stressHighMinutes: r.stressHighMinutes,
    recoveryHighMinutes: r.recoveryHighMinutes,
    chronicStressScore: r.chronicStressScore,
    chronicStressContributors: r.chronicStressContributors,
    resilienceLevel: r.resilienceLevel,
    resilienceDailyStress: r.resilienceDailyStress,
    resilienceDailyRestorativeTime: r.resilienceDailyRestorativeTime,
    resilienceDailySleepRecovery: r.resilienceDailySleepRecovery,
    resilienceGranular: r.resilienceGranular,
    resilienceConfidence: r.resilienceConfidence,
    daytimeStressCoverageMin: r.daytimeStressCoverageMin,
    chronicStressGranularNights: r.chronicStressGranularNights,
    stillRhrBpm: r.stillRhrBpm,
    stillRhrCoverageMin: r.stillRhrCoverageMin,
    bdiDerived: r.bdiDerived,
    bodyComp: r.bodyComp,
  }))
}

// Body composition (Sub-plan F §6.1/§7.1): derive fat/lean mass + BMR from every logged
// weight+body-fat row and persist the completed-form snapshot to oura_daily_derived.body_comp.
// Idempotent (COALESCE upsert), self-backfilling (processes all history — body_metrics is one
// row/day, a small table), and re-derivable from the two source columns. Body-comp is NOT
// BLE-derived, so `source = 'derived'`; it never touches the BLE-derived fields on the same row.
const BODY_COMP_MODEL_VERSION = 'atlas_2_1_0'

// DB-footprint readout for the admin console (Sub-plan G-2 / culling): per-table row counts + total
// bytes for the Oura tables, plus the `oura_raw_samples` decoded-vs-body_hex split so the owner can
// SEE what the culling levers reclaim (decoded is re-derivable; body_hex is archival). Read-only,
// admin-gated.
//
// **The row counts are COUNTED, not estimated (BF-54).** This read used `n_live_tup`, which CLAUDE.md
// already documents as a planner estimate maintained by autovacuum — and `last_analyze` is NULL on
// every table in this database, so it can be arbitrarily stale. Measured against production on
// 2026-08-30 it was not marginally wrong: `oura_raw_samples` read **552** against **180,415** real
// rows, `rr_intervals` **0** against 87,015, `error_events` **1** against 6,102. The owner's screen
// said 297 rows directly below a line reading "0 / 180,160", three orders of magnitude apart.
//
// The sizes stay from `pg_total_relation_size`, which is read from the filesystem and is exact — it
// is only the ROW columns of `pg_stat_user_tables` that are estimates. Counting 14 tables is a seq
// scan of tens of MB on a screen pressed occasionally, and the raw-sample split below already does a
// far more expensive full scan with `pg_column_size` on the largest table of the set.
const OURA_FOOTPRINT_TABLES = [
  // `oura_raw_packed` (Q-541) is listed beside `oura_raw_samples` deliberately: packing is only
  // observable as the two moving in opposite directions, and this readout is where the owner watches
  // that happen.
  'oura_raw_samples', 'oura_raw_packed', 'oura_accel_chunks', 'oura_heartrate', 'step_live_windows',
  'oura_daily', 'oura_daily_summary', 'oura_daily_derived', 'sleep_sessions', 'body_metrics',
  'oura_tags', 'oura_workouts', 'oura_ble_clock_anchors', 'oura_tokens',
]

export async function getOuraStorageStats(db: Db): Promise<import('../../repository').OuraStorageStats> {
  const tableList = sql.join(OURA_FOOTPRINT_TABLES.map(t => sql`${t}`), sql`, `)
  const sizeRows = (await db.execute(sql`
    SELECT relname AS table, pg_total_relation_size(relid) AS bytes
    FROM pg_stat_user_tables
    WHERE relname IN (${tableList})
    ORDER BY pg_total_relation_size(relid) DESC
  `)).rows as { table: string; bytes: string | number }[]

  // The names come from the module constant above, never from a request — but they are interpolated
  // as identifiers, so they are checked here too rather than trusted, the same belt-and-braces the
  // VACUUM allowlist below applies for the same reason.
  const bad = OURA_FOOTPRINT_TABLES.find(t => !/^[a-z_][a-z0-9_]*$/.test(t))
  if (bad) throw new Error(`getOuraStorageStats: ${bad} is not a plain identifier`)
  const countRows = (await db.execute(sql.raw(
    OURA_FOOTPRINT_TABLES.map(t => `SELECT '${t}' AS table, count(*)::bigint AS rows FROM ${t}`).join(' UNION ALL '),
  ))).rows as { table: string; rows: string | number }[]
  const countByTable = new Map(countRows.map(r => [r.table, Number(r.rows)]))

  const rawRow = ((await db.execute(sql`
    SELECT count(*)::bigint AS total_rows,
           count(*) FILTER (WHERE decoded IS NOT NULL)::bigint AS decoded_rows,
           COALESCE(sum(pg_column_size(decoded)), 0)::bigint AS decoded_bytes,
           COALESCE(sum(pg_column_size(body_hex)), 0)::bigint AS body_hex_bytes
    FROM oura_raw_samples
  `)).rows[0] ?? {}) as Record<string, string | number>

  return {
    // A table absent from `pg_stat_user_tables` cannot reach here (the size query is what produces
    // this list), so every row has a count.
    tables: sizeRows.map(r => ({ table: r.table, rows: countByTable.get(r.table) ?? 0, bytes: Number(r.bytes) })),
    rawSamples: {
      totalRows: Number(rawRow.total_rows ?? 0),
      decodedRows: Number(rawRow.decoded_rows ?? 0),
      decodedBytes: Number(rawRow.decoded_bytes ?? 0),
      bodyHexBytes: Number(rawRow.body_hex_bytes ?? 0),
    },
  }
}

// Culling Lever 1c — physically reclaim the disk that Lever 1b freed only logically. Nulling the
// `decoded` column (Lever 1b) writes new tuples and leaves the old JSONB-carrying ones as dead
// tuples; autovacuum reclaims that space for internal reuse but never shrinks the table file
// (Postgres MVCC — see docs/oura-ble-operations.md I17). VACUUM FULL rewrites the table into a
// smaller file, returning the space to the OS. It cannot run inside a transaction and takes a brief
// ACCESS EXCLUSIVE lock on the table, so it is admin-triggered only, never automatic. body_hex is
// untouched — no data is dropped, this only compacts. Not scoped to a user: VACUUM is whole-table.
/**
 * Tables this may rewrite, and why each is here.
 *
 * An allowlist rather than a validated identifier, because `VACUUM FULL` cannot take a bind
 * parameter — the table name is interpolated into the statement, so the only safe input is one that
 * never came from a request. A caller naming anything else is rejected.
 *
 * It is also a judgement list, not just a safety one: `VACUUM FULL` takes an ACCESS EXCLUSIVE lock
 * and needs free disk equal to the table's current size, so it belongs on tables where a deliberate,
 * owner-pressed rewrite is the right tool.
 */
export const VACUUM_FULL_TABLES = {
  // The original Lever 1c target. Nulling `decoded` frees space only logically — MVCC leaves dead
  // tuples that autovacuum reuses internally but never returns to the OS. Also what reclaims the
  // space after Q-541's packing backfill deletes the hot rows.
  oura_raw_samples: 'raw BLE frames',
  // Q-315. 4 live rows in 49 MB (measured 2026-08-18) — 6% of the whole database, held by dead
  // tuples and TOAST left behind after Q-539 fixed the write path and the rows were pruned. One
  // fault had written 5,771 rows because the dedupe key varied with a generated VALUES list, each
  // message truncated to exactly 2,000 chars of boilerplate. Nothing re-grows: this is a one-off
  // reclaim, not a recurring chore.
  error_events: 'server error log',
} as const

export type VacuumFullTable = keyof typeof VACUUM_FULL_TABLES

export async function vacuumTableFull(table: VacuumFullTable): Promise<{
  table: string; liveRows: number; beforeBytes: number; afterBytes: number; reclaimedBytes: number; ms: number
}> {
  // Belt and braces over the type: this value is interpolated into SQL, so it is checked against the
  // allowlist at runtime too rather than trusting a compile-time union a caller can cast past.
  if (!Object.prototype.hasOwnProperty.call(VACUUM_FULL_TABLES, table)) {
    throw new Error(`vacuumTableFull: ${table} is not in the allowlist`)
  }
  const pool = getPool()
  const client = await pool.connect()
  const sizeOf = async () =>
    Number((await client.query(`SELECT pg_total_relation_size($1)::bigint AS bytes`, [table])).rows[0]?.bytes ?? 0)
  try {
    const beforeBytes = await sizeOf()
    // Reported so the reclaim can be read honestly. A huge `before` against a handful of live rows
    // is the signature of pure bloat — which is exactly Q-315's case, and is a different situation
    // from a large table that is genuinely large.
    //
    // **Counted, not estimated (BF-54).** That reasoning is only sound on a real number, and this
    // read `n_live_tup`: against `oura_raw_samples` on 2026-08-30 it said 552 rows in 67 MB, i.e.
    // *pure bloat*, on a table holding **180,415** rows. Acting on that verdict takes an ACCESS
    // EXCLUSIVE lock with the timeouts deliberately lifted, and reclaims nothing. The count is a seq
    // scan, which is trivial beside the VACUUM FULL it is about to justify.
    const liveRows = Number((await client.query(
      `SELECT count(*)::bigint AS rows FROM ${table}`)).rows[0]?.rows ?? 0)
    // VACUUM FULL can outlast the pool's 15s statement_timeout on a large table; lift both timeouts
    // for this session only, then destroy the connection (release(true)) so the pool never hands a
    // timeout-disabled client to normal query traffic.
    await client.query('SET statement_timeout = 0')
    await client.query('SET idle_in_transaction_session_timeout = 0')
    const started = Date.now()
    await client.query(`VACUUM (FULL) ${table}`)
    const ms = Date.now() - started
    const afterBytes = await sizeOf()
    return { table, liveRows, beforeBytes, afterBytes, reclaimedBytes: Math.max(0, beforeBytes - afterBytes), ms }
  } finally {
    client.release(true)
  }
}

/** The original single-table entry point, kept so the existing admin button and its route are
 *  untouched by the generalisation. */
export async function vacuumOuraRawSamples(): Promise<{
  beforeBytes: number; afterBytes: number; reclaimedBytes: number; ms: number
}> {
  const { beforeBytes, afterBytes, reclaimedBytes, ms } = await vacuumTableFull('oura_raw_samples')
  return { beforeBytes, afterBytes, reclaimedBytes, ms }
}

export async function persistBodyCompFromMetrics(
  db: Db,
  userId: string,
  // Required, not defaulted: a default here would be a silent no-op — the backfill would run,
  // report a write count, and quietly persist uncorrected snapshots. Every caller must decide.
  // A loader, called once and only when there are rows to persist, so a run with nothing to write
  // skips its queries. A throw propagates: a failed read must not persist uncorrected snapshots.
  loadBodyFatCalibration: () => Promise<BodyFatCalibration | null>,
  // Omitted: every logged day (the ring rollup, the admin backfill). `dates` narrows to the days a
  // write just touched; `fromDay` to a day onward, which is how a run catches up on days missed.
  scope?: { dates?: string[]; fromDay?: string },
): Promise<number> {
  if (scope?.dates && scope.dates.length === 0) return 0
  const rows = await db
    .select({
      date: s.bodyMetrics.date,
      weightKg: s.bodyMetrics.weightKg,
      bodyFatPct: s.bodyMetrics.bodyFatPct,
      sourceMap: s.bodyMetrics.sourceMap,
    })
    .from(s.bodyMetrics)
    .where(and(eq(s.bodyMetrics.userId, userId), isNull(s.bodyMetrics.deletedAt),
      isNotNull(s.bodyMetrics.weightKg), isNotNull(s.bodyMetrics.bodyFatPct),
      scope?.dates ? inArray(s.bodyMetrics.date, scope.dates) : undefined,
      scope?.fromDay ? gte(s.bodyMetrics.date, scope.fromDay) : undefined))
  if (rows.length === 0) return 0
  const bodyFatCalibration = await loadBodyFatCalibration()
  let written = 0
  for (const r of rows) {
    // BF-2: per row, not per user — the calibration belongs to one instrument, and this backfill
    // walks the whole history, most of which was written by an instrument it does not cover.
    const corrected = correctBodyFatPct(r.bodyFatPct, r.sourceMap?.body_fat_pct ?? null, bodyFatCalibration)
    const snap = bodyCompSnapshot(r.weightKg, corrected?.pct ?? r.bodyFatPct)
    if (snap == null) continue
    await upsertOuraDailyDerived(db, userId, r.date, {
      source: 'derived',
      modelVersions: { bodyComp: BODY_COMP_MODEL_VERSION },
      bodyComp: snap,
    })
    written++
  }
  return written
}

/** The latest day holding a body-composition snapshot, or null before the first. */
export async function getLatestBodyCompDay(db: Db, userId: string): Promise<string | null> {
  const rows = await db
    .select({ day: s.ouraDailyDerived.day })
    .from(s.ouraDailyDerived)
    .where(and(eq(s.ouraDailyDerived.userId, userId), isNotNull(s.ouraDailyDerived.bodyComp)))
    .orderBy(desc(s.ouraDailyDerived.day))
    .limit(1)
  return rows[0]?.day ?? null
}

/**
 * The app's OWN derived scores for one local day, as persisted by the live routes and the
 * backfill (`oura_daily_derived`).
 *
 * Deliberately NOT `oura_daily`: that table's Cloud columns are frozen since the 2026-07-07 BLE
 * re-key, so reading them for a historical date shows numbers the app never actually served.
 * Deliberately NOT `buildDayAudit` either — that assembles a full audit from 28 days of history
 * across ~13 queries, which is the fan-out shape Q-107 blames for pool exhaustion; a screen the
 * user swipes day-to-day cannot afford it. This is the same value buildDayAudit persists, read
 * back in one query. Returns null when the day was never scored.
 */
export async function getDerivedScoresForDay(
  db: Db, userId: string, day: string,
): Promise<{ sleepScore: number | null; readinessScore: number | null; activityScore: number | null } | null> {
  const rows = await db
    .select({
      sleepScore:     s.ouraDailyDerived.sleepScore,
      readinessScore: s.ouraDailyDerived.readinessScore,
      activityScore:  s.ouraDailyDerived.activityScore,
    })
    .from(s.ouraDailyDerived)
    .where(and(eq(s.ouraDailyDerived.userId, userId), eq(s.ouraDailyDerived.day, day)))
    .limit(1)
  const r = rows[0]
  if (!r) return null
  return { sleepScore: r.sleepScore ?? null, readinessScore: r.readinessScore ?? null, activityScore: r.activityScore ?? null }
}

/**
 * The BLE rollup's durable incremental watermark (migration 184, Q-213 follow-up).
 *
 * Stage 1 narrowed the rollup to the span an ingest touched but held that span in process memory, so
 * every container restart re-derived the full 35-day window once — six minutes of a pegged main
 * thread, measured in production, on every deploy. Persisting it lets a cold start narrow from where
 * the last successful run reached.
 *
 * `lastRolledDs` is a ring deciseconds counter and restarts on a re-key, so the clock `epoch` is
 * stored alongside. `getOuraRollupWatermark` returns null when the stored epoch is not the ring's
 * current one — a counter from a previous epoch is not comparable, and the caller must fall back to
 * the full window rather than narrow against a meaningless number.
 */
export async function setOuraRollupWatermark(db: Db, userId: string, lastRolledDs: number, epoch: number) {
  await db.insert(s.ouraRollupState)
    .values({ userId, lastRolledDs, epoch })
    .onConflictDoUpdate({
      target: s.ouraRollupState.userId,
      set: { lastRolledDs: sql`excluded.last_rolled_ds`, epoch: sql`excluded.epoch`, updatedAt: sql`now()` },
      // Never move the watermark backwards. Runs can finish out of order (a slow full-history
      // redecode landing after a quick incremental one), and a regressed watermark would silently
      // re-roll a span that is already done — wasted work, not lost data, but the whole point of
      // this row is to stop that. A new epoch is the one case that must overwrite regardless, since
      // its counter restarts from a lower number.
      setWhere: sql`${s.ouraRollupState.lastRolledDs} < excluded.last_rolled_ds OR ${s.ouraRollupState.epoch} <> excluded.epoch`,
    })
}

/**
 * The watermark row as stored, epoch included and unfiltered — unlike `getOuraRollupWatermark`,
 * which nulls on an epoch mismatch because its caller is narrowing a re-derivation span and a
 * counter from a previous epoch is not comparable. A client watching for "the rollup has advanced"
 * needs the opposite: an epoch CHANGE is itself the signal (a re-key invalidates everything), so it
 * must see the epoch rather than have the row hidden behind it.
 */
export async function getOuraRollupState(db: Db, userId: string): Promise<{ lastRolledDs: number; epoch: number } | null> {
  const rows = await db
    .select({ lastRolledDs: s.ouraRollupState.lastRolledDs, epoch: s.ouraRollupState.epoch })
    .from(s.ouraRollupState)
    .where(eq(s.ouraRollupState.userId, userId))
    .limit(1)
  return rows[0] ?? null
}

export async function getOuraRollupWatermark(db: Db, userId: string, currentEpoch: number): Promise<number | null> {
  const rows = await db
    .select({ lastRolledDs: s.ouraRollupState.lastRolledDs, epoch: s.ouraRollupState.epoch })
    .from(s.ouraRollupState)
    .where(eq(s.ouraRollupState.userId, userId))
    .limit(1)
  const r = rows[0]
  if (!r) return null
  // A ring re-key restarts ds from zero, so a value from a previous epoch could be arbitrarily
  // larger or smaller than the current counter. Refuse to narrow against it.
  return r.epoch === currentEpoch ? r.lastRolledDs : null
}

// ── TN-3a: the 30-minute daytime-stress buckets ────────────────────────────────────────────────

export interface StressBucketRow {
  /** The bucket's MIDPOINT — see the `bucket_mid` column comment in schema.ts (LA-114). */
  bucketMid: Date
  level: number
}

/**
 * Replace one local day's stress buckets.
 *
 * A whole-day REPLACE rather than a merge, deliberately: the series is recomputed as a unit from
 * that day's frames, so a re-run with fewer buckets (a shorter waking window, a frame that failed
 * to decode) must SHRINK the stored day rather than leave orphans from the previous pass merged in
 * beside the new ones. The delete and the insert share a transaction so a day is never briefly
 * empty for a concurrent reader.
 *
 * Scoped to `user_id` on both statements — the rollup runs per user and a day string is not a
 * user-scoped key on its own.
 */
export async function replaceDaytimeStressBuckets(
  db: Db, userId: string, day: string, buckets: StressBucketRow[],
): Promise<void> {
  await db.transaction(async tx => {
    await lockAccountRow(tx as never, userId) // #5124
    await tx.delete(s.ouraDaytimeStressBuckets).where(
      and(eq(s.ouraDaytimeStressBuckets.userId, userId), eq(s.ouraDaytimeStressBuckets.day, day)),
    )
    if (buckets.length === 0) return
    // One repeated bucket instant would reject the whole day's insert (21000). Bare excluded.* arm.
    await tx.insert(s.ouraDaytimeStressBuckets).values(
      collapseOnConflict(
        buckets.map(b => ({ userId, day, bucketMid: b.bucketMid, level: b.level, updatedAt: new Date() })),
        b => b.bucketMid.getTime(),
      ),
    ).onConflictDoUpdate({
      target: [s.ouraDaytimeStressBuckets.userId, s.ouraDaytimeStressBuckets.bucketMid],
      set: { level: sql`excluded.level`, day: sql`excluded.day`, updatedAt: new Date() },
      // The conflict arm exists because a bucket INSTANT can land in a different local day than
      // the pass that wrote it last (a timezone change, or a wake window shifting across midnight):
      // the delete above only cleared THIS day, so the row may still be present under its old
      // `day`. Updating `day` is what re-files it.
      //
      // `setWhere` is scoped to the user per CLAUDE.md's standing rule for `onConflictDoUpdate`
      // arms. **It is redundant here, and that is recorded rather than left to look load-bearing**
      // — the primary key is `(user_id, bucket_mid)`, so one user's insert cannot conflict with
      // another user's row. Verified by deleting this line and re-running the suite: nothing
      // changed. It stays as cheap insurance against the key ever narrowing.
      setWhere: eq(s.ouraDaytimeStressBuckets.userId, userId),
    })
  })
}

/** One user's buckets over an inclusive local-day range, oldest first. */
export async function listDaytimeStressBuckets(
  db: Db, userId: string, from: string, to: string,
): Promise<{ day: string; bucketMid: Date; level: number }[]> {
  const rows = await db
    .select({
      day: s.ouraDaytimeStressBuckets.day,
      bucketMid: s.ouraDaytimeStressBuckets.bucketMid,
      level: s.ouraDaytimeStressBuckets.level,
    })
    .from(s.ouraDaytimeStressBuckets)
    .where(and(
      eq(s.ouraDaytimeStressBuckets.userId, userId),
      gte(s.ouraDaytimeStressBuckets.day, from),
      lte(s.ouraDaytimeStressBuckets.day, to),
    ))
    .orderBy(asc(s.ouraDaytimeStressBuckets.bucketMid))
  return rows.map(r => ({ day: r.day, bucketMid: r.bucketMid, level: Number(r.level) }))
}

/** Every stored bucket's day and instant for one user: a key listing, no levels. Used by the
 *  stress-bucket backfill (issue 2236) to know which days are already populated. */
export async function listDaytimeStressBucketKeys(
  db: Db, userId: string,
): Promise<{ day: string; bucketMid: Date }[]> {
  return db
    .select({ day: s.ouraDaytimeStressBuckets.day, bucketMid: s.ouraDaytimeStressBuckets.bucketMid })
    .from(s.ouraDaytimeStressBuckets)
    .where(eq(s.ouraDaytimeStressBuckets.userId, userId))
    .orderBy(asc(s.ouraDaytimeStressBuckets.bucketMid))
}

/** The backfill's plan and what the database accepted disagreed; the transaction rolled back. */
export class StressBackfillCountMismatchError extends Error {
  constructor(public readonly planned: number, public readonly written: number) {
    super(`stress backfill rolled back: planned ${planned} bucket rows, the database accepted ${written}`)
    this.name = 'StressBackfillCountMismatchError'
  }
}

/**
 * ADD missing stress buckets, and only add (issue 2236). `ON CONFLICT DO NOTHING` on the table's
 * natural key `(user_id, bucket_mid)`: an existing row is never updated, and nothing is deleted.
 * This is not `replaceDaytimeStressBuckets`, which replaces a whole day.
 *
 * One transaction. If the rows the database accepted differ from the rows planned (a concurrent
 * forward write landed an instant in between, say), it throws and rolls back, so a half-applied
 * plan is never left behind. Chunked inside the transaction to stay under the parameter limit.
 */
export async function addMissingDaytimeStressBuckets(
  db: Db, userId: string, rows: { day: string; bucketMid: Date; level: number }[],
): Promise<number> {
  const CHUNK = 1000
  return db.transaction(async tx => {
    let written = 0
    for (let i = 0; i < rows.length; i += CHUNK) {
      const inserted = await tx
        .insert(s.ouraDaytimeStressBuckets)
        .values(rows.slice(i, i + CHUNK).map(r => ({ userId, day: r.day, bucketMid: r.bucketMid, level: r.level, updatedAt: new Date() })))
        .onConflictDoNothing({ target: [s.ouraDaytimeStressBuckets.userId, s.ouraDaytimeStressBuckets.bucketMid] })
        .returning({ bucketMid: s.ouraDaytimeStressBuckets.bucketMid })
      written += inserted.length
    }
    if (written !== rows.length) throw new StressBackfillCountMismatchError(rows.length, written)
    return written
  })
}
