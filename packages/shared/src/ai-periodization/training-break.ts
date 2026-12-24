import { daysBetweenDateStrs } from '../date-utils'

/** A gap of this many local days or more between completed workouts is a break (#5090). */
export const BREAK_DAYS = 14

/**
 * The last local day of training before the newest break, or null when there is no break. Anything
 * from that day or earlier is from before the break.
 *
 * `completedDays` are the local days workouts were completed (`completedDay`), in any order, dashed or
 * slashed; `today` is dashed. A break is `BREAK_DAYS` or more between one and the next, or between the
 * last one and `today`. With no completed workout there is no break.
 */
export function lastDayBeforeBreak(completedDays: ReadonlyArray<string>, today: string): string | null {
  const days = [...new Set(completedDays.map(day => day.replace(/\//g, '-')))]
    .filter(day => day <= today)
    .sort()
  let next = today
  for (let i = days.length - 1; i >= 0; i--) {
    if (daysBetweenDateStrs(days[i], next) >= BREAK_DAYS) return days[i]
    next = days[i]
  }
  return null
}
