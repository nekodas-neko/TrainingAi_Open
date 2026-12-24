import { daysBetweenDateStrs } from '../date-utils'

/** A gap of this many local days or more between completed workouts is a break (#5090). */
export const BREAK_DAYS = 14

/**
 * The first local day after the newest break, or null when there is none.
 *
 * `completedDays` are the local days workouts were completed (`completedDay`), in any order, dashed or
 * slashed; `today` is dashed. A break
 * is `BREAK_DAYS` or more between one and the next, or between the last one and `today`; in that
 * second case the answer is `today`. With no completed workout there is no break.
 */
export function breakEndedOn(completedDays: ReadonlyArray<string>, today: string): string | null {
  const days = [...new Set(completedDays.map(day => day.replace(/\//g, '-')))]
    .filter(day => day <= today)
    .sort()
  let next = today
  for (let i = days.length - 1; i >= 0; i--) {
    if (daysBetweenDateStrs(days[i], next) >= BREAK_DAYS) return next
    next = days[i]
  }
  return null
}
