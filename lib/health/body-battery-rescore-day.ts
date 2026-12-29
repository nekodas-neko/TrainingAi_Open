/**
 * Recompute one finished, already stored Body Battery day and store it if it changed. The one per-day
 * step of both `rederiveBodyBattery` (the owner's job) and `body-battery-settle.ts` (#3925).
 */
import type { WorkoutRepository, BodyBatteryDailyRow } from '@/lib/data/repository'
import { finishedBodyBatteryDay } from '@/lib/health/body-battery-replay'
import { isMeasuredBatteryDay } from '@/lib/data/postgres/slices/body-battery'

const VALUES = [
  'anchor', 'anchorSource', 'endValue', 'dayMin', 'dayMax', 'totalCharged', 'totalDrained',
  'restingHr', 'hrMax', 'hrMaxObserved', 'hrSampleCount', 'modelVersion',
] as const satisfies readonly (keyof BodyBatteryDailyRow)[]

export interface RescoredBodyBatteryDay {
  /** `lost-read`: nothing stored (#4548). `kept`: the write guard refused, the stored day stays. */
  action: 'written' | 'kept' | 'unchanged' | 'lost-read'
  snapshot: BodyBatteryDailyRow
  degraded?: string[]
}

export async function rescoreStoredBodyBatteryDay(input: {
  repo: WorkoutRepository
  userId: string
  tz: string
  date: string
  stored: BodyBatteryDailyRow
  dryRun: boolean
}): Promise<RescoredBodyBatteryDay> {
  const { repo, userId, tz, date, stored, dryRun } = input
  // Taken before the first read, so anything arriving during the recompute is newer than the row.
  const asOf = new Date()
  const { snapshot, degraded } = await finishedBodyBatteryDay(repo, userId, tz, date)
  // A recompute that lost a read is built on less than the day holds (no exercise drain, no stress),
  // so it is never written over the stored day; a clean run does it.
  if (degraded) return { action: 'lost-read', snapshot, degraded }
  const same = VALUES.every(k => (stored[k] ?? null) === (snapshot[k] ?? null))
  let action: RescoredBodyBatteryDay['action'] = 'unchanged'
  if (!same) {
    // A real run takes the database's answer; a dry run predicts it from the same rule.
    const written = dryRun
      ? isMeasuredBatteryDay(snapshot) || !isMeasuredBatteryDay(stored)
      : await repo.upsertBodyBatteryDaily(userId, snapshot, asOf)
    action = written ? 'written' : 'kept'
  }
  if (!dryRun && action !== 'written') await repo.markBodyBatterySettled(userId, date, asOf)
  return { action, snapshot }
}
