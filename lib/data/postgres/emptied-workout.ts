/**
 * An emptied workout (#5206): one not finished whose every exercise was deleted. Its row stays live so
 * the next exercise of the same workout can still be stored, and until then nothing may read it as a
 * workout: not history, a streak, the calendar, a cycle count or an AI plan.
 *
 * The SQL is true for every workout that is NOT in that state, so a reader adds it to its `WHERE`.
 * `ws` is the name `workout_sessions` has in that query. A row with no exercise log at all (never
 * deleted from) is not emptied, so nothing already stored reads differently.
 */
export function notEmptiedWorkoutSql(ws = 'workout_sessions'): string {
  return `(${ws}.completed_at IS NOT NULL
    OR EXISTS (SELECT 1 FROM exercise_logs live WHERE live.workout_session_id = ${ws}.id AND live.deleted_at IS NULL)
    OR NOT EXISTS (SELECT 1 FROM exercise_logs gone WHERE gone.workout_session_id = ${ws}.id AND gone.deleted_at IS NOT NULL))`
}
