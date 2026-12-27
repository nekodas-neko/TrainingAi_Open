/**
 * #5235 — a finished day an Apple Health or Health Connect import changes is scored again at once.
 *
 * The rebuild used to clear every marked day's scores "for recompute", and nothing recomputed them:
 * the readiness read stores only today, and the finished-day scorer ran only for Oura writes. Last
 * night starts before midnight, so each morning's import emptied yesterday.
 *
 * {@link withImportRescore} reads each day's inputs before and after the rebuild, and acts only on a
 * finished day whose inputs differ. Today is left to the rebuild's own clear and the next read.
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
import { formatInTimeZone } from 'date-fns-tz'
import type { WorkoutRepository } from '@/lib/data/repository'
import { DEFAULT_TZ, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { HR_RETENTION_DAYS } from '@trainingai/shared/devices/hr-sample-limits'
import { canonicalNightForDate, nightSessions } from '@trainingai/shared/health/sleep-night'
import { SLEEP_SCORE_HISTORY_DAYS } from '@trainingai/shared/health/sleep-score-for-date'
import { RESCORE_WINDOW_DAYS, changedNightDates, nightFingerprints, scoreNightForDate } from '@/lib/health/rescore-nights'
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

async function rescoreImportedDays(
  repo: WorkoutRepository, userId: string, tz: string, from: string, today: string,
  before: DayInputs, heartDays: ReadonlySet<string>,
): Promise<void> {
  const { sessions, inputs: after } = await readDayInputs(repo, userId, tz, from, today)
  const changed = (side: keyof DayInputs) => new Set(changedNightDates(before[side], after[side]).filter(d => d < today))
  const night = changed('night')
  const vitals = changed('vitals')
  const movement = changed('movement')
  for (const day of heartDays) if (day >= from && day < today) movement.add(day)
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
    if (ouraFed(row) || tonight?.durationSource?.startsWith('oura')) continue
    const recent = day >= fillFrom
    try {
      const storedSleep = row?.sleepScore != null
      if (night.has(day) ? storedSleep || recent : !storedSleep && recent) {
        const score = scoreNightForDate(sessions, day, tz)
        if (score) {
          await repo.upsertOuraDailyDerived(userId, day, {
            sleepScore: score.score, sleepContributors: score.contributors, modelVersions: { sleep: score.modelVersion },
          })
        } else if (storedSleep) {
          await repo.clearNightDerivedScores(userId, day, { sleep: true, readiness: false })
        }
      }

      // Another writer's label (not our generic composite) is left alone.
      const storedReadiness = row?.readinessScore != null
      const replace = storedReadiness && (night.has(day) || vitals.has(day)) &&
        (row!.readinessSource == null || row!.readinessSource === 'generic-derived')
      if (replace || (!storedReadiness && recent && tonight)) {
        if (await scoreFinishedDayReadiness(repo, userId, day, tz, now)) {
          await refreshUnansweredReadinessVerdict(repo, userId, day)
        } else if (replace) {
          await repo.clearNightDerivedScores(userId, day, { sleep: false, readiness: true })
        }
      }

      const finalised = (row?.activityContributors as { finalisedAt?: unknown } | null | undefined)?.finalisedAt != null
      // Recent days only: scoring again also applies today's goals.
      if (movement.has(day) && finalised && recent) await finaliseActivityDay(repo, userId, tz, day, now)
    } catch (err) {
      logError(`[rescore-imported-days] scoring ${day} failed:`, err)
    }
  }
}

/**
 * Brackets one import rebuild. `rebuild` reports the instants whose heart rate it changed. Never
 * throws for the scoring: a failure on either side is logged and the rebuild's result is returned.
 */
export async function withImportRescore<T>(
  repo: WorkoutRepository, userId: string, timezone: string,
  rebuild: (onHeartChanged: (at: readonly Date[]) => void) => Promise<T>,
): Promise<T> {
  const tz = timezone || DEFAULT_TZ
  return repo.withOuraSleepWriteLock(userId, async () => {
    const today = todayInTz(tz)
    const from = shiftDateStr(today, -HR_RETENTION_DAYS)
    let before: DayInputs | null = null
    try {
      before = (await readDayInputs(repo, userId, tz, from, today)).inputs
    } catch (err) {
      logError('[rescore-imported-days] could not read the days before an import:', err)
    }
    const heartDays = new Set<string>()
    const result = await rebuild(at => { for (const t of at) heartDays.add(formatInTimeZone(t, tz, 'yyyy-MM-dd')) })
    if (before) {
      try {
        await rescoreImportedDays(repo, userId, tz, from, today, before, heartDays)
      } catch (err) {
        logError('[rescore-imported-days] re-scoring after an import failed:', err)
      }
    }
    return result
  })
}
