import { toAestDateStr } from '../date-utils'

/**
 * The local day a program session was last completed (#4597): its own newest completed workout, by
 * the session's id. Never derived from the session's exercises: an exercise's last log is the last
 * time that lift was logged in ANY session, so Legs and Lower sharing a squat would share a date.
 * `recent` is a session's workouts, newest first (`getRecentSessionsOfType`).
 */
export function lastTrainedDay(
  recent: ReadonlyArray<{ completedAt: Date | null }>,
  tz: string,
): string | null {
  const done = recent.find(s => s.completedAt != null)
  return done?.completedAt ? toAestDateStr(done.completedAt, tz) : null
}
