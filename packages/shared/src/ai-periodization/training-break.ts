import { daysBetweenDateStrs, toAestDateStr } from '../date-utils'
import { completedDay } from './last-trained'

/** A gap of this many local days or more between trained days is a break (#5090). */
export const BREAK_DAYS = 14

/**
 * The last local day of training before the newest break, or null when there is no break. Anything
 * from that day or earlier is from before the break.
 *
 * `trainedDays` are local days, in any order, dashed or slashed; `today` is dashed. A break is
 * `BREAK_DAYS` or more between one and the next, or between the last one and `today`. With no trained
 * day there is no break.
 */
export function lastDayBeforeBreak(trainedDays: ReadonlyArray<string>, today: string): string | null {
  const days = [...new Set(trainedDays.map(day => day.replace(/\//g, '-')))]
    .filter(day => day <= today)
    .sort()
  let next = today
  for (let i = days.length - 1; i >= 0; i--) {
    if (daysBetweenDateStrs(days[i], next) >= BREAK_DAYS) return days[i]
    next = days[i]
  }
  return null
}

/**
 * `lastDayBeforeBreak` over workouts, for what a plan is built from. A finished workout was trained on
 * the day it was completed. One never finished was trained on the day it started if it has a logged set
 * (`idsWithSets`, #5315); with none it was only opened, and would hide a real break. A workout started
 * today cannot move the answer, finished or not: the gap is counted up to today either way.
 */
export function lastDayBeforeTrainingBreak(
  workouts: ReadonlyArray<{ id: string; startedAt: Date; completedAt?: Date | null }>,
  idsWithSets: ReadonlySet<string>,
  today: string,
  tz: string,
): string | null {
  return lastDayBeforeBreak(workouts.flatMap(w =>
    completedDay(w.completedAt, tz) ?? (idsWithSets.has(w.id) ? toAestDateStr(w.startedAt, tz) : [])), today)
}
