/**
 * #5235 — a finished day an Apple Health or Health Connect import changes is scored again at once.
 *
 * The rebuild used to clear every marked day's scores "for recompute", and nothing recomputed them:
 * the readiness read stores only today, and the finished-day scorer ran only for Oura writes. Last
 * night starts before midnight, so each morning's import emptied yesterday.
 *
 * {@link withImportRescore} reads each day's inputs before the rebuild, which stores their hashes on
 * the days it rewrites (`owed`), and acts only on a finished day whose inputs now differ. A day stays
 * owed until it is scored, so a failure or a restart in between is made good by the next import.
 * Today is left to the rebuild's own clear and the next read.
 *
 * - **Sleep Score:** the night changed → `scoreNightForDate`, or cleared when the night is gone.
 * - **Readiness:** the night, HRV or resting heart rate changed → `scoreFinishedDayReadiness`, the
 *   scorer the Oura path uses, or cleared when it can no longer score the day.
 * - **Activity:** steps, energy or heart rate changed on a finalised day of the last
 *   `RESCORE_WINDOW_DAYS` → its own scorer. Older days keep the score their own goals gave them.
 * - **A score nothing changed under is not touched.** One that was never stored is filled when
 *   something about a recent day (`RESCORE_WINDOW_DAYS`, as the Oura path's) changed. A day nothing
 *   changes is never visited, so this is not a backfill.
 * - **A day Oura fed is never touched** (#3077).
 */
import { createHash } from 'node:crypto'
import type { OwedImportDay, OweImportDay, WorkoutRepository } from '@/lib/data/repository'
import { createSlotGate } from '@/lib/data/postgres/slot-gate'
import { DEFAULT_TZ, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { HR_RETENTION_DAYS } from '@trainingai/shared/devices/hr-sample-limits'
import { canonicalNightForDate, nightSessions } from '@trainingai/shared/health/sleep-night'
import { SLEEP_SCORE_HISTORY_DAYS } from '@trainingai/shared/health/sleep-score-for-date'
import { RESCORE_WINDOW_DAYS, nightFingerprints, scoreNightForDate } from '@/lib/health/rescore-nights'
import { scoreFinishedDayReadiness } from '@/lib/health/night-readiness'
import { finaliseActivityDay } from '@/lib/health/activity-finalise-day'
import { refreshUnansweredReadinessVerdict } from '@/lib/health/readiness-verdict-refresh'
import { logError } from '@/lib/observability/log-error'

/** A day's inputs, one string per kind of score they feed. */
export interface DayInputs {
  night: Map<string, string>
  vitals: Map<string, string>
  movement: Map<string, string>
}

/** The same mean summed in another order can differ in its last digit (#5159). */
const stable = (values: (number | null | undefined)[]) =>
  JSON.stringify(values.map(v => (v == null ? null : Math.round(v * 1e6) / 1e6)))

async function readDayInputs(repo: WorkoutRepository, userId: string, tz: string, from: string, today: string) {
  const [sessions, body] = await Promise.all([
    repo.listSleepSessions(userId, shiftDateStr(from, -SLEEP_SCORE_HISTORY_DAYS), today),
    repo.listBodyMetrics(userId, from, today),
  ])
  const inputs: DayInputs = { night: nightFingerprints(sessions, tz, from, today), vitals: new Map(), movement: new Map() }
  for (const m of body) {
    if (m.hrvMs != null || m.restingHeartRate != null) inputs.vitals.set(m.date, stable([m.hrvMs, m.restingHeartRate]))
    // Not body weight: a late record would change it on every later day.
    inputs.movement.set(m.date, stable([m.steps, m.activeCalories]))
  }
  return { sessions, inputs }
}

/** A day any Oura input fed: its stored scores are not this import's to change (#3077). */
function ouraFed(row: { readinessSource?: string | null; readinessContributors?: unknown } | undefined): boolean {
  if (!row) return false
  if (row.readinessSource === 'ble-derived') return true
  return Object.values((row.readinessContributors ?? {}) as Record<string, { source?: unknown } | null>)
    .some(c => typeof c?.source === 'string' && c.source.startsWith('oura'))
}

// An import keeps one connection (the user's lock) while its queries need more, so only a few run at
// once and everyone else waits holding none. The pool has ten.
const importGate = createSlotGate(() => 3)

const hash = (value: string | undefined) =>
  value === undefined ? null : createHash('sha1').update(value).digest('base64url').slice(0, 16)

/** Equals no hash and no missing input, so whatever a day holds by then is scored. */
const OWED = '*'

const owedHashes = (inputs: DayInputs, day: string) =>
  ({ night: hash(inputs.night.get(day)), vitals: hash(inputs.vitals.get(day)), movement: hash(inputs.movement.get(day)) })

async function rescoreOwedDays(
  repo: WorkoutRepository, userId: string, tz: string, from: string, today: string,
): Promise<void> {
  const owedRows = await repo.listOwedImportDays(userId)
  if (owedRows.length === 0) return
  const { sessions, inputs: after } = await readDayInputs(repo, userId, tz, from, today)
  const night = new Set<string>()
  const vitals = new Set<string>()
  const movement = new Set<string>()
  const done = new Set<string>()
  // Kinds an earlier scoring started on and did not finish.
  const unfinished = { night: new Set<string>(), vitals: new Set<string>(), movement: new Set<string>() }
  for (const { day, owed } of owedRows) {
    done.add(day)
    // Today belongs to the next read, and an older day is past what these reads cover.
    if (day < from || day >= today) continue
    const now = owedHashes(after, day)
    if (owed.night === OWED) unfinished.night.add(day)
    if (owed.vitals === OWED) unfinished.vitals.add(day)
    if (owed.movement === OWED) unfinished.movement.add(day)
    if (owed.night !== now.night) night.add(day)
    if (owed.vitals !== now.vitals) vitals.add(day)
    if (owed.movement !== now.movement || owed.heart) movement.add(day)
  }
  for (const day of done) {
    if (night.has(day) || vitals.has(day) || movement.has(day)) continue
    await repo.clearOwedImportDay(userId, day)
  }
  // Oldest first: a day's activity is scored before the next day's readiness reads it.
  const days = [...new Set([...night, ...vitals, ...movement])].sort()
  if (days.length === 0) return

  const rows = new Map((await repo.getOuraDailyDerived(userId, days[0], days[days.length - 1])).map(r => [r.day, r]))
  const nights = nightSessions(sessions, tz)
  const fillFrom = shiftDateStr(today, -RESCORE_WINDOW_DAYS)
  const now = new Date()

  for (const day of days) {
    const row = rows.get(day)
    const tonight = canonicalNightForDate(nights, day, tz)
    if (ouraFed(row) || tonight?.durationSource?.startsWith('oura')) {
      await repo.clearOwedImportDay(userId, day)
      continue
    }
    const recent = day >= fillFrom
    const finalised = (row?.activityContributors as { finalisedAt?: unknown } | null | undefined)?.finalisedAt != null
    // Recent days only: scoring again also applies today's goals.
    const rescoreActivity = movement.has(day) && ((finalised && recent) || unfinished.movement.has(day))
    // Said before anything is stored: after a part-finished score the day may return to its old
    // inputs, and comparing with those would leave the part that was stored.
    const inputsNow = owedHashes(after, day)
    await repo.setOwedImportDay(userId, day, {
      night: night.has(day) ? OWED : inputsNow.night,
      vitals: vitals.has(day) ? OWED : inputsNow.vitals,
      movement: rescoreActivity ? OWED : inputsNow.movement,
      heart: false,
    })
    // A retry still fills what the first attempt set out to, however old the day has become.
    const fill = recent || unfinished.night.has(day)
    // Each score on its own, so one that fails does not skip the others.
    let complete = true
    const part = async (name: string, score: () => Promise<void>) => {
      try {
        await score()
      } catch (err) {
        complete = false
        logError(`[rescore-imported-days] scoring ${name} for ${day} failed:`, err)
      }
    }

    await part('sleep', async () => {
      const storedSleep = row?.sleepScore != null
      if (!(night.has(day) ? storedSleep || fill : !storedSleep && recent)) return
      const score = scoreNightForDate(sessions, day, tz)
      if (score) {
        await repo.upsertOuraDailyDerived(userId, day, {
          sleepScore: score.score, sleepContributors: score.contributors, modelVersions: { sleep: score.modelVersion },
        })
      } else if (storedSleep) {
        await repo.clearNightDerivedScores(userId, day, { sleep: true, readiness: false })
      }
    })

    await part('readiness', async () => {
      // Another writer's label (not our generic composite) is left alone.
      const storedReadiness = row?.readinessScore != null
      const replace = storedReadiness && (night.has(day) || vitals.has(day)) &&
        (row!.readinessSource == null || row!.readinessSource === 'generic-derived')
      if (!replace && !(!storedReadiness && (fill || unfinished.vitals.has(day)) && tonight)) return
      if (await scoreFinishedDayReadiness(repo, userId, day, tz, now)) {
        await refreshUnansweredReadinessVerdict(repo, userId, day)
      } else if (replace) {
        await repo.clearNightDerivedScores(userId, day, { sleep: false, readiness: true })
      }
    })

    await part('activity', async () => {
      if (rescoreActivity) await finaliseActivityDay(repo, userId, tz, day, now)
    })

    if (complete) await repo.clearOwedImportDay(userId, day)
  }
}

/**
 * Brackets one import rebuild. `rebuild` stores what `owe` answers on each day it rewrites. A failed
 * read of the days beforehand fails the import with its days still pending; a failure in the scoring
 * is logged and leaves the day owed.
 */
export async function withImportRescore<T>(
  repo: WorkoutRepository, userId: string, timezone: string,
  rebuild: (owe: OweImportDay) => Promise<T>,
): Promise<T> {
  const tz = timezone || DEFAULT_TZ
  return importGate.run(() => repo.withOuraSleepWriteLock(userId, async () => {
    const today = todayInTz(tz)
    const from = shiftDateStr(today, -HR_RETENTION_DAYS)
    const { inputs: before } = await readDayInputs(repo, userId, tz, from, today)
    const result = await rebuild((day, heartChanged, stored): OwedImportDay | undefined => {
      if (stored) return { ...stored, heart: stored.heart || heartChanged }
      if (day < from || day >= today) return undefined
      return { ...owedHashes(before, day), heart: heartChanged }
    })
    try {
      await rescoreOwedDays(repo, userId, tz, from, today)
    } catch (err) {
      logError('[rescore-imported-days] re-scoring after an import failed:', err)
    }
    return result
  }))
}
