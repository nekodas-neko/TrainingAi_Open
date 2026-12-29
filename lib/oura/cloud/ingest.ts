// Writes Oura Cloud documents into our tables (#2859), every one as source `oura_cloud`.
//
// Each table's own upsert decides what lands, so the ladder in `source-rank.ts` holds unchanged:
//   - `oura_daily` and `body_metrics` merge per field. The ring's BLE values (`oura_ble`) and a manual
//     entry outrank `oura_cloud`, so a Cloud value fills a field only where nothing better is stored,
//     except from the day the user switched to the Oura API: there a ring value is a partial left
//     from the switch, and Oura's replaces it (`mergeSet`, #2985). A re-import rewrites such a day.
//   - `sleep_sessions` and `oura_heartrate` are keyed by instant, not by day, so a Cloud period or
//     point that a ring, strap or manual row already covers is skipped instead of duplicated.
//   - `oura_workouts` holds only Oura's workouts, keyed by Oura's id.
//   - `oura_cloud_sleep_periods`, `oura_cloud_daily` and `oura_sessions` (#2982) hold only Oura's
//     values, so each write replaces what Oura sent before. Three columns are read now (#3081):
//     a period's `sleep_type` decides which periods make a night (#3057), and a day's
//     `readiness_contributors` (#2984) and `met` with its `class_5_min` wear gate (#2985) are inputs.
//     The rest is still storage no screen reads.
//   - `source_day_tags` and `source_rest_periods` (#3898) are the generic shapes for the person's own
//     entries. Stored, no reader.
// Every upsert is idempotent: the same documents written twice leave the same rows.
//
// The BLE raw archive (`oura_raw_samples`, `oura_raw_packed`) is never touched here.
import type { OuraCloudHeartrateWrite, WorkoutRepository } from '@/lib/data/repository'
import { withNightRescore, rescoreReadinessDocuments, readinessDocumentChanged, unpackRescoreTarget, holdDeferredReadiness, type NightRescoreTarget } from '@/lib/health/rescore-nights'
import { OURA_ENTRY_SOURCE, OURA_TAG_GENERATIONS, type OuraCloudWrites } from './documents'
import { reportOuraCloudIssue } from './report'
import { stillRhrDaysBetween, stillRhrDaysForDocuments, type StillRhrRefresh } from './still-rhr'
import { logError } from '@/lib/observability/log-error'

/**
 * Re-attributes the completed workouts a heart-rate write overlaps (#3078,
 * `reattributeWorkoutsHrInWindow`). Every writer of Oura Cloud heart rate takes one, so a workout
 * whose series landed after it was completed is refreshed whichever path brought the series.
 */
export type OuraWorkoutHrReattribute = (userId: string, from: Date, to: Date, tz: string) => Promise<number>

/**
 * After a heart-rate write: re-attributes the workouts over the span of the points that actually
 * changed, never over a re-read that changed nothing. A failure is reported under `kind` and never
 * fails the write it follows.
 */
export async function reattributeAfterHeartRate(
  workoutHr: OuraWorkoutHrReattribute | undefined, userId: string, write: OuraCloudHeartrateWrite, tz: string, kind: string,
): Promise<void> {
  if (!workoutHr || write.changed === 0 || !write.changedFrom || !write.changedTo) return
  try {
    await workoutHr(userId, write.changedFrom, write.changedTo, tz)
  } catch (err) {
    reportOuraCloudIssue(kind, err instanceof Error ? err.message : 'unknown', { userId })
  }
}

/**
 * After a heart-rate write: refreshes the still-period resting HR of the completed days the changed
 * points fall on (#2634). Never throws, and does nothing for a re-read that changed nothing.
 */
export async function refreshStillRhrAfterHeartRate(
  stillRhr: StillRhrRefresh | undefined, userId: string, write: OuraCloudHeartrateWrite, tz: string,
): Promise<void> {
  if (!stillRhr || write.changed === 0 || !write.changedFrom || !write.changedTo) return
  await stillRhr(userId, stillRhrDaysBetween(write.changedFrom, write.changedTo, tz))
}

/** The slice of the repository the writer needs, so tests can hand it a fake. */
/** #3069: where the ring-battery readings go, and where the next read starts. */
export type OuraBatteryStore = Pick<WorkoutRepository, 'getLatestOuraCloudBatteryAt' | 'insertOuraCloudBatteryReadings'>

export type OuraCloudWriter = Pick<WorkoutRepository,
  'upsertOuraDaily' | 'upsertBodyMetrics' | 'upsertOuraCloudSleep' | 'tombstoneOuraCloudSleep' | 'syncOuraMainSleepBodyMetrics' | 'fillOvernightHrv' |
  'upsertOuraWorkouts' | 'tombstoneOuraWorkouts' | 'tombstoneOuraWorkoutsAbsent' | 'upsertOuraCloudHeartrate' |
  'upsertOuraCloudSleepPeriods' | 'upsertOuraCloudDaily' | 'upsertOuraSessions' | 'tombstoneOuraSessions' | 'tombstoneOuraSessionsAbsent'> & OuraEntryWriter

/** #3898: where the person's tags and rest periods go. */
export type OuraEntryWriter = Pick<WorkoutRepository,
  'upsertSourceDayTags' | 'upsertSourceRestPeriods' | 'tombstoneSourceDayTags' | 'tombstoneSourceRestPeriods' |
  'tombstoneSourceDayTagsAbsent' | 'tombstoneSourceRestPeriodsAbsent'>

export interface OuraCloudWriteCounts {
  dailyRows: number
  bodyRows: number
  sleepWritten: number
  sleepSkippedOverlap: number
  sleepTombstoned: number
  workouts: number
  heartRatePoints: number
  sleepPeriods: number
  cloudDays: number
  sessions: number
  dayTags: number
  restPeriods: number
}

export const NO_WRITES: OuraCloudWriteCounts = {
  dailyRows: 0, bodyRows: 0, sleepWritten: 0, sleepSkippedOverlap: 0, sleepTombstoned: 0, workouts: 0, heartRatePoints: 0,
  sleepPeriods: 0, cloudDays: 0, sessions: 0, dayTags: 0, restPeriods: 0,
}

/** What `writeOuraCloudData` would write, without writing: the dry run's numbers. */
export function plannedCounts(writes: OuraCloudWrites): OuraCloudWriteCounts {
  return {
    dailyRows: writes.daily.length,
    bodyRows: writes.body.length,
    sleepWritten: writes.sleep.length,
    sleepSkippedOverlap: 0,
    sleepTombstoned: writes.deletedSleepIds.length + writes.retypedSleepIds.length,
    workouts: writes.workouts.length,
    heartRatePoints: 0,
    sleepPeriods: writes.sleepPeriods.length,
    cloudDays: writes.cloudDaily.length,
    sessions: writes.sessions.length,
    dayTags: writes.dayTags.length,
    restPeriods: writes.restPeriods.length,
  }
}

/**
 * A tag or rest-period write failed. The database's own error carries the row, note text included,
 * so only its code is kept: this is what gets logged and reported.
 */
export class OuraEntryWriteError extends Error {
  constructor(readonly entries: string, cause: unknown) {
    const code = (cause as { code?: unknown; cause?: { code?: unknown } } | null)?.cause?.code ?? (cause as { code?: unknown } | null)?.code
    super(`Oura ${entries} could not be stored (${typeof code === 'string' ? code : 'no database code'})`)
    this.name = 'OuraEntryWriteError'
  }
}

/** #3898: writes the person's tags and rest periods. One failing does not stop the other.
 *  `readStartedAt`: when the list being written was read, so a delete since then is not undone. */
export async function writeOuraCloudEntries(
  writer: OuraEntryWriter, userId: string, writes: Pick<OuraCloudWrites, 'dayTags' | 'restPeriods'>, readStartedAt?: Date,
): Promise<{ dayTags: number; restPeriods: number; failed: OuraEntryWriteError[] }> {
  const failed: OuraEntryWriteError[] = []
  const attempt = async (entries: string, write: () => Promise<number>) => {
    try {
      return await write()
    } catch (err) {
      failed.push(new OuraEntryWriteError(entries, err))
      return 0
    }
  }
  const dayTags = writes.dayTags.length === 0 ? 0 : await attempt('day tags',
    () => writer.upsertSourceDayTags(userId, OURA_ENTRY_SOURCE, writes.dayTags, OURA_TAG_GENERATIONS, readStartedAt))
  const restPeriods = writes.restPeriods.length === 0 ? 0 : await attempt('rest periods',
    () => writer.upsertSourceRestPeriods(userId, OURA_ENTRY_SOURCE, writes.restPeriods, readStartedAt))
  return { dayTags, restPeriods, failed }
}

/**
 * Writes one batch of mapped documents. The heart-rate series goes through `upsertOuraCloudHeartrate` directly.
 *
 * `stillRhr` (#2634): with it, a batch carrying a day's MET series refreshes that day's still-period
 * resting HR once the rows are in.
 * `rescore` (#3079): with it, a sleep write that changes, adds or removes a recent night re-scores
 * that night's day (`rescore-nights.ts`), and a `daily_readiness` document re-scores the recent
 * day's readiness it feeds (#3872). Production passes a scoring target from
 * `rescoreWithTodayReadiness` (`lib/health/today-readiness-scorer.ts`), so today's readiness is scored too;
 * a bare repository re-scores sleep but skips today's readiness. Tests that only count writes leave it out.
 */
export async function writeOuraCloudData(
  writer: OuraCloudWriter, userId: string, writes: OuraCloudWrites, rescore?: NightRescoreTarget, stillRhr?: StillRhrRefresh,
): Promise<OuraCloudWriteCounts> {
  // #3905: the webhook's deferred readiness jobs start only once every write below is awaited. Each
  // used to start the moment it was handed over, racing the writes after it (the contributors).
  const held = holdDeferredReadiness(rescore)
  try {
    return await writeHeld(writer, userId, writes, held.target, stillRhr)
  } finally {
    held.release()
  }
}

async function writeHeld(
  writer: OuraCloudWriter, userId: string, writes: OuraCloudWrites, rescore?: NightRescoreTarget, stillRhr?: StillRhrRefresh,
): Promise<OuraCloudWriteCounts> {
  // #3872 review: the days a `daily_readiness` document covers (only it maps the temperature
  // fields), all read before the write: which of them the document changed, which had no
  // temperature until now, and the readiness each had stored. Only the webhook (a deferred target)
  // skips an unchanged document, so a duplicate starts no job on the per-user lock the morning's
  // sleep writes wait on. The daily reconcile scores inline and re-scores even an identical
  // document: it is the backstop for a webhook job lost to a restart. The stored score is taken
  // here, not when the job runs: a readiness read can persist the new score in between, and the job
  // would then see no change and leave a Body Battery anchor frozen on the old one.
  const readinessDocs = writes.daily.filter(r => 'temperatureDeviation' in r)
  let readinessDays = readinessDocs.map(r => r.date).sort()
  let temperatureArrived: string[] = []
  let priorReadiness = new Map<string, number | null>()
  if (rescore && readinessDays.length > 0) {
    const { repo, scoring } = unpackRescoreTarget(rescore)
    const deferred = scoring.deferReadiness != null
    const [from, to] = [readinessDays[0], readinessDays[readinessDays.length - 1]]
    try {
      const [daily, derived, storedContributors] = await Promise.all([
        repo.getOuraDaily(userId, from, to), repo.getOuraDailyDerived(userId, from, to),
        deferred ? repo.getOuraCloudReadinessContributors(userId, from, to) : Promise.resolve([]),
      ])
      const prior = new Map(daily.map(r => [r.date, r]))
      // #3905: the contributors are part of the document, so a revision of only them is a change.
      const priorContributors = new Map(storedContributors.map(r => [r.date, r.readinessContributors]))
      const incomingContributors = new Map(writes.cloudDaily.filter(r => 'readinessContributors' in r).map(r => [r.date, r.readinessContributors]))
      if (deferred) {
        readinessDays = readinessDocs.filter(r => readinessDocumentChanged(r, prior.get(r.date), {
          incoming: incomingContributors.get(r.date), stored: priorContributors.get(r.date) ?? null,
        })).map(r => r.date).sort()
      }
      temperatureArrived = readinessDocs
        .filter(r => r.temperatureDeviation != null && prior.get(r.date)?.temperatureDeviation == null)
        .map(r => r.date)
      priorReadiness = new Map(derived.map(r => [r.day, r.readinessScore ?? null]))
    } catch (err) {
      // Unknown, so every day is treated as changed: one extra scoring beats a missed one.
      logError('[oura] could not read the days before a readiness document write:', err)
    }
  }
  await writer.upsertOuraDaily(userId, writes.daily, 'oura_cloud')
  await writer.upsertBodyMetrics(userId, writes.body, 'oura_cloud')
  // #3905: before any scoring below. Readiness reads the `recovery_index` contributor from these rows
  // when a night has no recovery hours; written after, the score used the previous document's.
  const cloudDays = await writer.upsertOuraCloudDaily(userId, writes.cloudDaily)
  // The period rows go first and inside the re-score window: `listSleepSessions` reads each
  // period's type from them, and the type decides which periods make the night (#3061). Written
  // after the sleep rows, a new night was scored before its types existed, so a short `sleep`
  // fragment beside the `long_sleep` joined it; and a write that only retyped a period was never
  // seen at all. The tombstone still runs after, so it has the last word on a deleted period.
  // #3080: a `rest` retype is tombstoned like a delete, and the day's HRV and resting HR are set from
  // its main period once every period is in. All of it inside the window, so the re-score sees it.
  const touchesSleep = writes.sleep.length > 0 || writes.deletedSleepIds.length > 0 ||
    writes.retypedSleepIds.length > 0 || writes.sleepPeriods.length > 0
  // #3374: before any night is written or scored, the person's past nights get our figure, so none is
  // judged against a normal only partly ours. Only a sleep write does this or waits for the sleep lock.
  let overnightHrv = true
  const fill = touchesSleep ? async () => { overnightHrv = await writer.fillOvernightHrv(userId) } : undefined
  const { sleep, sleepTombstoned, sleepPeriods } = await withNightRescore(touchesSleep ? rescore : undefined, userId, async () => {
    const sleepPeriods = await writer.upsertOuraCloudSleepPeriods(userId, writes.sleepPeriods)
    const sleep = writes.sleep.length > 0
      ? await writer.upsertOuraCloudSleep(userId, writes.sleep)
      : { written: 0, skippedOverlap: 0, movedFrom: undefined }
    const sleepTombstoned = await writer.tombstoneOuraCloudSleep(userId, writes.deletedSleepIds) +
      (writes.retypedSleepIds.length > 0 ? await writer.tombstoneOuraCloudSleep(userId, writes.retypedSleepIds, { keepPeriodType: true }) : 0)
    if (touchesSleep) {
      await writer.syncOuraMainSleepBodyMetrics(userId, {
        // #5227: and the day a period left, so Oura's HRV and resting HR do not stay behind on it.
        days: [...writes.sleep.map(r => r.date), ...writes.sleepPeriods.map(p => p.day), ...(sleep.movedFrom ?? [])],
        ouraIds: [...writes.deletedSleepIds, ...writes.retypedSleepIds],
      }, { overnightHrv })
    }
    return { sleep, sleepTombstoned, sleepPeriods }
  }, undefined, fill)
  // After the night's own re-score, so a batch carrying both scores the day on both.
  if (rescore) await rescoreReadinessDocuments(rescore, userId, readinessDays, temperatureArrived, priorReadiness)
  // #3080: a period a higher-ranked night keeps out is reported, counts only, never silent.
  if (sleep.skippedOverlap > 0) {
    reportOuraCloudIssue('sleep:skipped-overlap', `${sleep.skippedOverlap} Oura sleep period(s) kept out by a higher-ranked night`, { userId })
  }
  // #3081: a value Oura added to an enum keeps its document, and is said out loud. Field names and
  // counts only: the value is in `oura_cloud_sleep_periods.sleep_type` for a sleep type, and the
  // pinned spec is where a new one is added.
  const unknown = Object.entries(writes.unknownValues ?? {}).filter(([, n]) => (n ?? 0) > 0)
  if (unknown.length > 0) {
    reportOuraCloudIssue('document:unknown-value',
      `values outside the pinned spec, documents kept: ${unknown.map(([field, n]) => `${field} ×${n}`).join(', ')}`, { userId })
  }
  const workouts = await writer.upsertOuraWorkouts(userId, writes.workouts)
  const sessions = await writer.upsertOuraSessions(userId, writes.sessions)
  // #2634: a day's activity document is what makes its still-period resting HR computable.
  if (stillRhr) await stillRhr(userId, stillRhrDaysForDocuments(writes.cloudDaily))
  // Last, so nothing above depends on them. A failure throws: a webhook asks Oura to send it again.
  const entries = await writeOuraCloudEntries(writer, userId, writes)
  if (entries.failed.length > 0) throw entries.failed[0]
  return {
    dailyRows: writes.daily.length,
    bodyRows: writes.body.length,
    sleepWritten: sleep.written,
    sleepSkippedOverlap: sleep.skippedOverlap,
    sleepTombstoned,
    workouts,
    heartRatePoints: 0,
    sleepPeriods,
    cloudDays,
    sessions,
    dayTags: entries.dayTags,
    restPeriods: entries.restPeriods,
  }
}
