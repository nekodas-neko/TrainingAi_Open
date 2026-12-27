/** #2435 — scoring and storing one finished day's Activity score. */
import type { WorkoutRepository } from '@/lib/data/repository'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { activityContributorsRow, type ActivityDay } from '@trainingai/shared/health/activity-day'
import { loadActivityDay, type LoadActivityDayOptions } from '@trainingai/shared/health/activity-day-load'
import { ACTIVITY_MODEL_VERSION } from '@trainingai/shared/health/activity-score'

type ActivityRepo = Parameters<typeof loadActivityDay>[0] & Pick<WorkoutRepository, 'upsertOuraDailyDerived'>

/** Scores a finished day without storing it. Refuses a day that has not ended. */
export async function scoreFinishedActivityDay(
  repo: ActivityRepo,
  userId: string,
  tz: string,
  date: string,
  now: Date = new Date(),
  options?: LoadActivityDayOptions,
): Promise<ActivityDay> {
  const dayEnd = dateStrMidnightInTz(shiftDateStr(date, 1), tz)
  if (now < dayEnd) throw new Error(`[activity-finalise] ${date} has not ended in ${tz}`)
  return loadActivityDay(repo, userId, tz, date, options)
}

/**
 * Stores a scored day, stamped `finalisedAt`. A day with nothing to score is stamped too, with no
 * score, so it is not scored again on every read until it leaves the look-back.
 */
export async function storeFinishedActivityDay(
  repo: Pick<WorkoutRepository, 'upsertOuraDailyDerived'>,
  userId: string,
  date: string,
  day: ActivityDay,
  now: Date = new Date(),
): Promise<void> {
  await repo.upsertOuraDailyDerived(userId, date, {
    activityScore: day.result?.score ?? null,
    activityContributors: activityContributorsRow(day, now.getTime()),
    // Which model scored the stored value (#3388), so a day keeps the rule it was scored on.
    modelVersions: { activity: ACTIVITY_MODEL_VERSION },
  })
}

/** Scores a finished day and stores it as final. Returns the scored day. Production callers use the
 *  two halves separately (so a scoring and a storing failure are reported apart); this is the pair
 *  in one call, for tests. */
export async function finaliseActivityDay(
  repo: ActivityRepo,
  userId: string,
  tz: string,
  date: string,
  now: Date = new Date(),
  options?: LoadActivityDayOptions,
): Promise<ActivityDay> {
  const day = await scoreFinishedActivityDay(repo, userId, tz, date, now, options)
  await storeFinishedActivityDay(repo, userId, date, day, now)
  return day
}
