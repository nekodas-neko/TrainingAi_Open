import { toAestDateStr } from '../date-utils'

/**
 * The local day of a completion time; `null` when there is none. "Trained" means a completed workout,
 * on the day it was completed (#4597, #4610): the Workout card and the AI Periodization card read it
 * from `getLastCompletedWorkoutBySession`, and the Training calendar dots the same days.
 * Never derived from the session's exercises: an exercise's last log is the last time that lift was
 * logged in ANY session, so Legs and Lower sharing a squat would share a date.
 */
export function completedDay(completedAt: Date | null | undefined, tz: string): string | null {
  return completedAt ? toAestDateStr(completedAt, tz) : null
}
