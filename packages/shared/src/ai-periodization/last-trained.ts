import { toAestDateStr } from '../date-utils'

/**
 * The local day a program session was last completed, as the AI Periodization overview reads it
 * (#4597): the first completed workout among the session's newest few (`getRecentSessionsOfType`,
 * newest first), by its completion day. Three unfinished workouts in a row push an older completed
 * one out of that list, so this answers `null` there. The overview keeps that answer; the Workout
 * card uses `completedDay` over `getLastCompletedWorkoutBySession`, which does not.
 * Never derived from the session's exercises: an exercise's last log is the last time that lift was
 * logged in ANY session, so Legs and Lower sharing a squat would share a date.
 */
export function lastTrainedDay(
  recent: ReadonlyArray<{ completedAt: Date | null }>,
  tz: string,
): string | null {
  return completedDay(recent.find(s => s.completedAt != null)?.completedAt, tz)
}

/** The local day of a completion time; `null` when there is none. */
export function completedDay(completedAt: Date | null | undefined, tz: string): string | null {
  return completedAt ? toAestDateStr(completedAt, tz) : null
}
