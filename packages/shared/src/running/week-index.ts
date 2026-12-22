import { toAestDay, daysBetweenDateStrs } from '../date-utils'

const DAYS_PER_WEEK = 7

/** 0-based week index since a plan's creation, counted in local calendar days (#4305): day 0-6 is
 *  week 0, day 7-13 is week 1. `createdAt` is an instant, so its local day in `tz` is the start; a plan
 *  made at 09:00 Monday reaches week 1 on the next Monday, not a day later, and a daylight-saving
 *  change does not shift it. Clamped at 0 so bad input never gives a negative index. */
export function weekIndexSince(createdAt: Date, todayIso: string, tz: string): number {
  const days = daysBetweenDateStrs(toAestDay(createdAt, tz), todayIso)
  return Math.max(0, Math.floor(days / DAYS_PER_WEEK))
}
