import type { PoolClient } from 'pg'
import { getPool } from '@/lib/data/postgres/client'
import { DECREMENT_SESSIONS_IN_PHASE_SQL } from '@/lib/data/postgres/slices/periodization'
import { notEmptiedWorkoutSql } from '@/lib/data/postgres/emptied-workout'
import { lockAccountThenWorkoutForUpdateOn } from '@/lib/coach/lock-wait'

/**
 * Soft-deletes a whole workout session and its exercise_logs + set_logs
 * (tombstoned via deleted_at, not hard-deleted), scoped to the owning user.
 * Returns the distinct exercise names so callers can reconcile personal
 * records afterward.
 *
 * Server-only path (mirrors DELETE /api/workout-entry). The tombstone lets
 * getSyncDelta propagate the delete to devices that haven't synced yet —
 * a hard delete is invisible to them and the session resurrects on pull.
 */
export async function deleteWorkoutSession(
  userId: string,
  workoutSessionId: string,
): Promise<{ deleted: boolean; exerciseNames: string[] }> {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    const done = await tombstoneWorkoutSessionInTx(client, userId, workoutSessionId, new Date().toISOString())
    if (done == null) {
      await client.query('ROLLBACK')
      return { deleted: false, exerciseNames: [] }
    }
    await client.query('COMMIT')
    return { deleted: true, exerciseNames: done.exerciseNames }
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

/**
 * Stamps a workout finished, or, for one whose every exercise was deleted (#5206), deletes it as a
 * session delete does, so no empty workout reaches history or a counter. True only when it was stamped.
 * False writes nothing else: finished already, deleted, or not this user's.
 *
 * One transaction: the account row, the workout row `FOR UPDATE`, then every read in a later statement,
 * so a set upload or an exercise delete of this workout has committed before it is judged, or waits.
 * `plan_phase` already stored is never replaced, and an absent pause total leaves the column NULL.
 */
export async function finishWorkoutSessionRow(
  userId: string, workoutSessionId: string, completedAt: Date, pausedSec?: number, planPhase?: string,
): Promise<boolean> {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    const [row] = await lockAccountThenWorkoutForUpdateOn<{ completed_at: Date | null; deleted_at: Date | null }>(
      client, userId,
      `SELECT completed_at, deleted_at FROM workout_sessions WHERE id = $1 AND user_id = $2`,
      [workoutSessionId, userId],
    )
    let stamped = false
    if (row && row.deleted_at == null && row.completed_at == null) {
      const done = await client.query(
        `UPDATE workout_sessions SET completed_at = $3, paused_sec = COALESCE($4, paused_sec), plan_phase = COALESCE(plan_phase, $5)
         WHERE id = $1 AND user_id = $2 AND ${notEmptiedWorkoutSql()}`,
        [workoutSessionId, userId, completedAt, pausedSec ?? null, planPhase ?? null],
      )
      stamped = done.rowCount === 1
      // Open, not deleted, and not stamped under the lock: it is emptied. Children keep their `deleted_at`.
      if (!stamped) {
        await tombstoneWorkoutSessionInTx(client, userId, workoutSessionId, new Date().toISOString(), { liveChildrenOnly: true })
      }
    }
    await client.query('COMMIT')
    return stamped
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

/**
 * #4316: the exercise names of a session this user owns that is ALREADY tombstoned, or null when it
 * is not theirs, not deleted, or absent. The retry of a delete whose reconcile failed lands here: the
 * tombstone committed, so `deleteWorkoutSession` reports nothing deleted, and these names are what is
 * left to reconcile. Reads the tombstoned logs too, as `tombstoneWorkoutSessionInTx` does.
 */
export async function tombstonedSessionExerciseNames(userId: string, workoutSessionId: string): Promise<string[] | null> {
  const db = getPool()
  const { rows: owned } = await db.query(
    `SELECT 1 FROM workout_sessions WHERE id = $1 AND user_id = $2 AND deleted_at IS NOT NULL`,
    [workoutSessionId, userId],
  )
  if (owned.length === 0) return null
  const { rows } = await db.query<{ exercise_name: string }>(
    `SELECT DISTINCT exercise_name FROM exercise_logs WHERE workout_session_id = $1`,
    [workoutSessionId],
  )
  return rows.map(r => r.exercise_name)
}

/**
 * The delete itself, inside a transaction the caller owns: tombstones the session, its exercise logs
 * and their sets, and keeps the phase counter honest. Null when the session is not the user's or is
 * already deleted (nothing written). Shared by `deleteWorkoutSession` and the #3802 clean-up job, so
 * the two cannot drift. The caller reconciles personal records for the returned names after commit.
 *
 * `liveChildrenOnly` (the #3802 job) leaves an exercise or set log that is already tombstoned as it
 * is, so its original `deleted_at` survives and the returned counts are the rows actually written.
 * The app's delete leaves it off, and its queries are unchanged: they re-stamp every child.
 */
export interface TombstonedSession {
  exerciseNames: string[]
  /** Rows each statement touched. */
  written: { sessions: number; exerciseLogs: number; setLogs: number; phaseCountersDecremented: number }
}

export async function tombstoneWorkoutSessionInTx(
  client: Pick<PoolClient, 'query'>,
  userId: string,
  workoutSessionId: string,
  now: string,
  opts: { liveChildrenOnly?: boolean } = {},
): Promise<TombstonedSession | null> {
  const liveOnly = opts.liveChildrenOnly ? ' AND deleted_at IS NULL' : ''
  const { rows: owned } = await client.query(
    // #5206: `FOR UPDATE`, so a set upload of this workout has committed before its logs are tombstoned,
    // or waits and then finds the workout deleted.
    `SELECT 1 FROM workout_sessions WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL FOR UPDATE`,
    [workoutSessionId, userId],
  )
  if (owned.length === 0) return null

  const { rows: nameRows } = await client.query<{ exercise_name: string }>(
    `SELECT DISTINCT el.exercise_name
     FROM exercise_logs el
     WHERE el.workout_session_id = $1`,
    [workoutSessionId],
  )
  const exerciseNames = nameRows.map(r => r.exercise_name)

  // Capture program-session, completion time and plan phase before delete to keep the
  // AI-periodization phase counter honest (mirrors workout-entry DELETE).
  const { rows: sessRows } = await client.query<{ session_id: string | null; plan_phase: string | null; completed_at: Date | null }>(
    `SELECT session_id, plan_phase, completed_at FROM workout_sessions WHERE id = $1 AND user_id = $2`,
    [workoutSessionId, userId],
  )
  const programSessionId = sessRows[0]?.session_id ?? null
  const completedAt = sessRows[0]?.completed_at ?? null
  const planPhase = sessRows[0]?.plan_phase ?? null

  const ws = await client.query(
    `UPDATE workout_sessions SET deleted_at = $3, updated_at = $3 WHERE id = $1 AND user_id = $2`,
    [workoutSessionId, userId, now],
  )
  // The session changed hands (or went) between the read above and this write: nothing is written, and
  // the caller rolls back whatever this transaction did.
  if ((ws.rowCount ?? 0) !== 1) return null
  const el = await client.query(
    `UPDATE exercise_logs SET deleted_at = $2, updated_at = $2 WHERE workout_session_id = $1
       AND EXISTS (SELECT 1 FROM workout_sessions ws WHERE ws.id = $1 AND ws.user_id = $3)${liveOnly}`,
    [workoutSessionId, now, userId],
  )
  const sl = await client.query(
    `UPDATE set_logs SET deleted_at = $2 WHERE exercise_log_id IN
       (SELECT el.id FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
        WHERE el.workout_session_id = $1 AND ws.user_id = $3)${liveOnly}`,
    [workoutSessionId, now, userId],
  )

  // Completing a session increments sessions_in_phase, so deleting one must
  // decrement it — but only when the deleted session fell inside the current
  // phase window (the one rule in the canonical definition above `reconcileSessionsInPhase`) AND was actually completed
  // (canonical definition, AI-5) — an abandoned session that never completed
  // was never counted, so deleting it must not decrement. Floor at 0.
  let phaseCountersDecremented = 0
  if (programSessionId && completedAt) {
    const d = await client.query(
      DECREMENT_SESSIONS_IN_PHASE_SQL,
      [userId, programSessionId, completedAt, planPhase],
    )
    phaseCountersDecremented = d.rowCount ?? 0
  }
  return {
    exerciseNames,
    written: { sessions: ws.rowCount ?? 0, exerciseLogs: el.rowCount ?? 0, setLogs: sl.rowCount ?? 0, phaseCountersDecremented },
  }
}
