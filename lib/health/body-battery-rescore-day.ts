/**
 * Recompute one finished Body Battery day and store it if it changed. The one per-day step of both
 * `rederiveBodyBattery` (the owner's job, stored days only) and `body-battery-settle.ts` (#3925), which
 * also passes a day that has no row yet (#5358).
 */
import type { WorkoutRepository, BodyBatteryDailyRow } from '@/lib/data/repository'
import { finishedBodyBatteryDay } from '@/lib/health/body-battery-replay'
import { isMeasuredBatteryDay } from '@/lib/data/postgres/slices/body-battery'

const VALUES = [
  'anchor', 'anchorSource', 'endValue', 'dayMin', 'dayMax', 'totalCharged', 'totalDrained',
  'restingHr', 'hrMax', 'hrMaxObserved', 'hrSampleCount', 'modelVersion',
] as const satisfies readonly (keyof BodyBatteryDailyRow)[]

export interface RescoredBodyBatteryDay {
  /** `lost-read`: nothing stored (#4548). `kept`: the write guard refused, the stored day stays.
   *  `nothing-to-store`: a day with no row that recorded no movement, or has no morning level of its own. */
  action: 'written' | 'kept' | 'unchanged' | 'lost-read' | 'nothing-to-store'
  snapshot: BodyBatteryDailyRow
  degraded?: string[]
}

export async function rescoreStoredBodyBatteryDay(input: {
  repo: WorkoutRepository
  userId: string
  tz: string
  date: string
  /** Null when the day has no row. */
  stored: BodyBatteryDailyRow | null
  dryRun: boolean
}): Promise<RescoredBodyBatteryDay> {
  const { repo, userId, tz, date, stored, dryRun } = input
  // Taken before the first read, so anything arriving during the recompute is newer than the row.
  const asOf = new Date()
  const { snapshot, degraded } = await finishedBodyBatteryDay(repo, userId, tz, date)
  // A recompute that lost a read is built on less than the day holds (no exercise drain, no stress),
  // so it is never written over the stored day; a clean run does it.
  if (degraded) return { action: 'lost-read', snapshot, degraded }
  // #5358: a first row is made only from what the day holds. A `default` start is a made-up 50, and the live
  // route can show one as provisional for today; nobody would come back to correct it on a finished day.
  if (!stored && (!isMeasuredBatteryDay(snapshot) || snapshot.anchorSource === 'default')) {
    return { action: 'nothing-to-store', snapshot }
  }
  const same = stored != null && VALUES.every(k => (stored[k] ?? null) === (snapshot[k] ?? null))
  let action: RescoredBodyBatteryDay['action'] = 'unchanged'
  if (!same) {
    // A real run takes the database's answer; a dry run predicts it from the same rule.
    const written = dryRun
      ? isMeasuredBatteryDay(snapshot) || !stored || !isMeasuredBatteryDay(stored)
      : await repo.upsertBodyBatteryDaily(userId, snapshot, asOf)
    action = written ? 'written' : 'kept'
  }
  if (!dryRun && action !== 'written') await repo.markBodyBatterySettled(userId, date, asOf)
  return { action, snapshot }
}
