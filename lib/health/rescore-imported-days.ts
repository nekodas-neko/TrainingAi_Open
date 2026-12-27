/**
 * #5235 — a finished day an Apple Health or Health Connect import changes is scored again at once.
 *
 * The rebuild used to clear every marked day's scores "for recompute", and nothing recomputed them:
 * the readiness read stores only today, and the finished-day scorer ran only for Oura writes. Last
 * night starts before midnight, so each morning's import emptied yesterday.
 *
 * {@link withImportRescore} reads each day's inputs before the rebuild, which stores their hashes on
 * the days it rewrites (`owed`), and scores a finished day whose inputs now differ. A day stays owed
 * until it is scored, so a failure or a restart in between is made good by the next import.
 *
 * **Today is not scored here, only cleared** (#5247): each stored score whose own inputs this import
 * changed, for the next read to rewrite. What is cleared stays owed as `'*'`, so a day that is never
 * read again is scored by the first import after it has ended. So is a night or vitals score the
 * clear leaves standing under changed inputs.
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
import type { SleepSession } from '@trainingai/shared/types/body'
import { createSlotGate } from '@/lib/data/postgres/slot-gate'
import { createKeyQueue } from '@/lib/data/postgres/user-lock'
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
// once and everyone else waits holding none. The pool has ten. One person's imports queue among
// themselves before they ask for a slot, or those waiting on that person's lock would take them all.
const importGate = createSlotGate(() => 3)
const inPersonsTurn = createKeyQueue()

const hash = (value: string | undefined) =>
  value === undefined ? null : createHash('sha1').update(value).digest('base64url').slice(0, 16)

/** Equals no hash and no missing input, so whatever a day holds by then is scored. */
const OWED = '*'

const owedHashes = (inputs: DayInputs, day: string) =>
  ({ night: hash(inputs.night.get(day)), vitals: hash(inputs.vitals.get(day)), movement: hash(inputs.movement.get(day)) })

/** What one rebuild saw, for the day that has not ended. */
interface Rebuilt {
  source: string
  before: DayInputs
  heartDays: Set<string>
}

/** Clears each of today's stored scores whose inputs changed, and marks what is owed for the day. */
async function clearToday(
  repo: WorkoutRepository, userId: string, tz: string, day: string, marks: OwedImportDay[],
  sessions: SleepSession[], after: DayInputs, rebuilt: Rebuilt,
): Promise<void> {
  const now = owedHashes(after, day)
  const was = owedHashes(rebuilt.before, day)
  // Only this import's own change clears. One a mark still holds because the process stopped before
  // this ran is owed and not cleared: a read since may have scored the day from it.
  const changed = (kind: 'night' | 'vitals' | 'movement') => was[kind] !== now[kind]
  const moved = (kind: 'night' | 'vitals' | 'movement') =>
    changed(kind) || marks.some(m => m[kind] !== undefined && m[kind] !== OWED && m[kind] !== now[kind])
  const cleared = (kind: 'night' | 'vitals' | 'movement') => marks.some(m => m[kind] === OWED)

  const [row] = await repo.getOuraDailyDerived(userId, day, day)
  if (ouraFed(row) || canonicalNightForDate(nightSessions(sessions, tz), day, tz)?.durationSource?.startsWith('oura')) {
    await repo.clearOwedImportDay(userId, day)
    return
  }
  // #2992: our own composite only, and only one this source fed. A row with no contributor sources
  // predates them. With readiness already cleared here, the rest of that row is still ours to clear.
  const sources = Object.values((row?.readinessContributors ?? {}) as Record<string, { source?: unknown } | null>)
    .flatMap(c => (typeof c?.source === 'string' ? [c.source] : []))
  const ours = row?.readinessSource === 'generic-derived'
    ? sources.length === 0 || sources.includes(rebuilt.source)
    : row?.readinessSource == null && row?.readinessScore == null && (cleared('night') || cleared('vitals'))
  const movementChanged = changed('movement') || rebuilt.heartDays.has(day)
  const clear = {
    sleep: ours && changed('night') && row?.sleepScore != null,
    readiness: ours && (changed('night') || changed('vitals')) && row?.readinessScore != null,
    activity: ours && movementChanged && row?.activityScore != null,
  }

  // A night or vitals score left standing under changed inputs is owed like a cleared one: no later
  // comparison would find the change.
  const owed: OwedImportDay = { heart: false }
  if (cleared('night') || (moved('night') && (row?.sleepScore != null || row?.readinessScore != null))) owed.night = OWED
  if (cleared('vitals') || (moved('vitals') && row?.readinessScore != null)) owed.vitals = OWED
  const movementMissed = ours && (moved('movement') || marks.some(m => m.heart))
  if (cleared('movement') || clear.activity || (movementMissed && row?.activityScore != null)) owed.movement = OWED
  // Said first: a score cleared with nothing owed would be lost.
  await repo.setOwedImportDay(userId, day, owed.night || owed.vitals || owed.movement ? owed : null)
  if (clear.sleep || clear.readiness || clear.activity) await repo.clearNightDerivedScores(userId, day, clear)
}

async function rescoreOwedDays(
  repo: WorkoutRepository, userId: string, tz: string, from: string, rebuilt: Rebuilt,
): Promise<void> {
  const owedRows = await repo.listOwedImportDays(userId)
  if (owedRows.length === 0) return
  // Read again: an import can start before midnight and end after it, and that day is now finished.
  const today = todayInTz(tz)
  const { sessions, inputs: after } = await readDayInputs(repo, userId, tz, from, shiftDateStr(today, 1))
  const night = new Set<string>()
  const vitals = new Set<string>()
  const movement = new Set<string>()
  const done = new Set<string>()
  const todays: OwedImportDay[] = []
  // Kinds an earlier scoring started on and did not finish.
  const unfinished = { night: new Set<string>(), vitals: new Set<string>(), movement: new Set<string>() }
  for (const { day, owed } of owedRows) {
    if (day === today) todays.push(owed)
    // Today and after are still being lived, and stay owed.
    if (day >= today) continue
    done.add(day)
    // An older day is past what these reads cover.
    if (day < from) continue
    const now = owedHashes(after, day)
    if (owed.night === OWED) unfinished.night.add(day)
    if (owed.vitals === OWED) unfinished.vitals.add(day)
    if (owed.movement === OWED) unfinished.movement.add(day)
    const differs = (kind: 'night' | 'vitals' | 'movement') => owed[kind] !== undefined && owed[kind] !== now[kind]
    if (differs('night')) night.add(day)
    if (differs('vitals')) vitals.add(day)
    if (differs('movement') || owed.heart) movement.add(day)
  }
  for (const day of done) {
    if (night.has(day) || vitals.has(day) || movement.has(day)) continue
    await repo.clearOwedImportDay(userId, day)
  }
  if (todays.length > 0) {
    try {
      await clearToday(repo, userId, tz, today, todays, sessions, after, rebuilt)
    } catch (err) {
      logError(`[rescore-imported-days] clearing today (${today}) failed:`, err)
    }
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
    // Recent days only: scoring again also applies today's goals. A score stored before its day ended
    // was made from part of it, so it is as due as a finalised one.
    const rescoreActivity = movement.has(day) &&
      ((recent && (finalised || row?.activityScore != null)) || unfinished.movement.has(day))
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
  repo: WorkoutRepository, userId: string, timezone: string, source: string,
  rebuild: (owe: OweImportDay) => Promise<T>,
): Promise<T> {
  const tz = timezone || DEFAULT_TZ
  return inPersonsTurn(userId, () => importGate.run(() => repo.withOuraSleepWriteLock(userId, async () => {
    const today = todayInTz(tz)
    const from = shiftDateStr(today, -HR_RETENTION_DAYS)
    // To tomorrow: an import that runs past midnight can rewrite the new day.
    const to = shiftDateStr(today, 1)
    const { inputs: before } = await readDayInputs(repo, userId, tz, from, to)
    const heartDays = new Set<string>()
    const result = await rebuild((day, heartChanged, stored): OwedImportDay | undefined => {
      if (heartChanged) heartDays.add(day)
      if (day < from || day > to) return stored
      // A kind the stored mark says nothing about is compared with what this import found.
      return { ...owedHashes(before, day), ...stored, heart: !!stored?.heart || heartChanged }
    })
    try {
      await rescoreOwedDays(repo, userId, tz, from, { source, before, heartDays })
    } catch (err) {
      logError('[rescore-imported-days] re-scoring after an import failed:', err)
    }
    return result
  })))
}
