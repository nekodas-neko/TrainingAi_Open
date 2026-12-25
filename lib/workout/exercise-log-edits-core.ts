// #3916. The data layer's outbox push (`pushMutations` in `lib/data/postgres/adapter.ts`) calls this
// with its own repository. It must not import `@/lib/data`, statically or through `import()`: the
// data layer reaching a module that reaches back into `@/lib/data` is the cycle that broke
// `/api/readiness-score` on the dev bundler (#3911), and
// `lib/health/__tests__/data-layer-readiness-cycle.test.ts` fails if one comes back.
import { z } from 'zod'
import { getPool } from '@/lib/data/postgres/client'
import { dropSessionHrr } from '@/lib/data/postgres/session-hrr-memo'
import { notEmptiedWorkoutSql } from '@/lib/data/postgres/emptied-workout'
import { DECREMENT_SESSIONS_IN_PHASE_SQL } from '@/lib/data/postgres/slices/periodization'
import type { WorkoutRepository } from '@/lib/data/repository'
import { estimateOneRm, isDeloadedForEstimate, BW_REF, withPrescribedBars, type OneRmSetInput, type RMStyleSet } from '@trainingai/shared/1rm'
import { computeIntensityPct } from '@trainingai/shared/workout/set-aggregates'
import { priceExerciseVolume } from '@trainingai/shared/workout/exercise-volume'
import { toAestDateStr } from '@trainingai/shared/date-utils'
import { PushedEditedAtSchema, isSupersededEdit, type EditStamp } from '@trainingai/shared/sync/edited-at'
import { loggedStyleFromSetRows } from '@trainingai/shared/workout/logged-style'
import { lockAccountThenWorkoutForUpdateOn } from '@/lib/coach/lock-wait'

/**
 * Editing and deleting a logged exercise — the ONE implementation both write paths call (RV-175).
 *
 * `PATCH`/`DELETE /api/workout-entry` held this SQL inline, and the outbox had no domain for either,
 * so an offline edit showed "Updated", then "Failed to update", and was gone. `pushMutations`
 * (`exercise_log_edit`, `exercise_log_delete`) now calls these same functions, per CLAUDE.md's
 * "one write function per domain" — the two paths cannot drift because there is only one.
 *
 * Moved verbatim from the route: the statements, their order and their comments are unchanged.
 */

export const ExerciseLogEditSchema = z.object({
  exerciseLogId: z.string().uuid(),
  weights:       z.array(z.number().min(-100).max(500)).min(1).max(20),
  reps:          z.array(z.number().int().min(0).max(100)).min(1).max(20),
  // Issue 2721: when the phone made this edit (epoch ms). Optional: a client that predates it, or a
  // stamp from a broken clock, is applied as before. The web PATCH never sends it; a live write is stamped with server time.
  editedAt:      PushedEditedAtSchema,
}).strict()
export type ExerciseLogEdit = z.infer<typeof ExerciseLogEditSchema>

export const ExerciseLogDeleteSchema = z.object({
  exerciseLogId: z.string().uuid(),
  // Issue 2721: accepted so a stamped client is not rejected by `.strict()`; a delete always applies.
  editedAt:      PushedEditedAtSchema,
}).strict()

async function ownsExerciseLog(userId: string, exerciseLogId: string): Promise<boolean> {
  const { rows } = await getPool().query(
    `SELECT 1 FROM exercise_logs el
     JOIN workout_sessions ws ON ws.id = el.workout_session_id
     WHERE el.id = $1 AND ws.user_id = $2 AND el.deleted_at IS NULL`,
    [exerciseLogId, userId],
  )
  return rows.length > 0
}

/**
 * `found: false` when the log is absent, deleted, or not this user's. Throws on a database failure.
 *
 * `superseded: true` (issue 2721) when `stamp` is a phone's edit time older than the row's
 * `client_edited_at` — a stale offline edit arriving after a server-side fix. Nothing is written
 * except `updated_at` on the log and its sets, so the pull carries the newer copy back to the phone.
 * A live web PATCH passes no stamp and is stamped with server time.
 */
export async function editExerciseLogWithRepo(
  repo: WorkoutRepository,
  userId: string,
  edit: ExerciseLogEdit,
  stamp: EditStamp = { kind: 'server' },
): Promise<{ found: boolean; superseded: boolean }> {
  const { exerciseLogId, weights, reps } = edit
  if (!(await ownsExerciseLog(userId, exerciseLogId))) return { found: false, superseded: false }

  const db = getPool()
  const { rows: ctxRows } = await db.query<{
    exercise_name: string; style_id: string | null; phase_type: string | null; workout_session_id: string
    logged_at: Date; exercise_deloaded: boolean; is_early_deload: boolean; session_started_at: Date
  }>(
    `SELECT el.exercise_name, el.style_id, ws.phase_type, el.workout_session_id, el.logged_at,
            el.exercise_deloaded, ws.is_early_deload, ws.started_at AS session_started_at
     FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
     WHERE el.id = $1 AND el.deleted_at IS NULL`,
    [exerciseLogId],
  )
  // #5173: deleted, or its account, since the ownership read above.
  if (ctxRows.length === 0) return { found: false, superseded: false }
  const exerciseName = ctxRows[0].exercise_name
  const exerciseType = await repo.getExerciseType(exerciseName)
  const styles = await repo.listProgressionStyles(userId)
  const isBaseline = ctxRows[0].phase_type === 'baseline'
  const isAnyDeload = ctxRows[0].phase_type === 'deload' || ctxRows[0].is_early_deload
  // The same predicate the log path and the device use (#2761): a correction to deload work must
  // keep `estimated_1rm = 0`, or a phase-deload log enters the working 1RM basis on its next edit.
  const deloaded = isDeloadedForEstimate({ exerciseDeloaded: ctxRows[0].exercise_deloaded, isAnyDeload, isBaseline })

  // Issue 3663: re-score against the style the log was scored with when it was written. The log
  // path scores the payload's `progressionStyle` (the AI's prescribed percentages, or the static
  // style), and stores each set's share of it on `set_logs` (`planned_pct`, `planned_reps`,
  // `use_for_1rm`). Those rows are the record of that style, so they are read first. Preview sends
  // no style id, and the current app sends the session exercise's static style even when the AI
  // prescribed different percentages, so `style_id` alone re-scored a Preview log with no style at
  // all (about 11% low) and an AI-driven log against the wrong one. `style_id` remains the fallback
  // for rows logged before the planned columns existed.
  const { rows: plannedRows } = await db.query<{
    set_number: number; planned_pct: number | null; planned_reps: number | null
    use_for_1rm: boolean | null; planned_weight_kg: number | null
  }>(
    `SELECT set_number, planned_pct, planned_reps, use_for_1rm, planned_weight_kg FROM set_logs
     WHERE exercise_log_id = $1 AND deleted_at IS NULL ORDER BY set_number`,
    [exerciseLogId],
  )
  const baseStyle: RMStyleSet[] | null = loggedStyleFromSetRows(plannedRows, weights.length, exerciseType)
    ?? styles.find(st => st.id === ctxRows[0].style_id)?.sets
    ?? null

  // Issue 2200: an edit re-scores each set against the bar it was given (`planned_weight_kg`, kept
  // by set number) and the last real 1RM before this log, the basis the bars came from. A bar that
  // basis could not have produced is ignored per set, so a row with no stored bar — every row
  // before #2445 — re-scores exactly as it did before.
  let style = baseStyle
  if (baseStyle && exerciseType !== 'bodyweight') {
    const barRows = plannedRows.filter(r => r.planned_weight_kg != null)
    if (barRows.length > 0) {
      const bars = weights.map((_, i) => barRows.find(r => r.set_number === i + 1)?.planned_weight_kg ?? null)
      const basisKg = await repo.getPrescriptionBasisBefore(userId, exerciseName, new Date(ctxRows[0].logged_at), exerciseLogId)
      style = withPrescribedBars(baseStyle, bars, basisKg)
    }
  }

  const sets: OneRmSetInput[] = weights.map((w, i) => ({ weightKg: w, reps: reps[i] ?? 0 }))
  const { estimated1rm, target80 } = estimateOneRm(sets, { exerciseType, style, isBaseline, deloaded })
  const effectiveWeights = exerciseType === 'bodyweight'
    ? weights.map(w => Math.max(1, BW_REF + w))
    : weights

  // #4315: priced as the log path prices it, so an edit never reprices a bodyweight set from its raw
  // weights. The weigh-in is the latest at or before the session's local day (the day the log path
  // priced it on; the last set's `logged_at` can fall past midnight), read before the transaction so
  // the lock below is not held across it. A blank timezone falls back to the default, never throws.
  const { rows: tzRows } = await db.query<{ timezone: string | null }>(`SELECT timezone FROM users WHERE id = $1`, [userId])
  const { volume, avgReps } = await priceExerciseVolume(repo, {
    userId, exerciseName, exerciseType, weights, reps,
    loggedDate: toAestDateStr(new Date(ctxRows[0].session_started_at), tzRows[0]?.timezone || undefined),
  })

  const client = await db.connect()
  try {
    await client.query('BEGIN')

    // Issue 2721: read the row's stamp under a lock, so a fix landing between this check and the
    // writes below cannot be overwritten either. Scoped to this user's log on this connection, not
    // left to `ownsExerciseLog`'s read on another one.
    const { rows: stampRows } = await client.query<{ client_edited_at: Date | null; deleted_at: Date | null }>(
      `SELECT client_edited_at, deleted_at FROM exercise_logs
       WHERE id = $1 AND workout_session_id IN (SELECT id FROM workout_sessions WHERE user_id = $2)
       FOR UPDATE`,
      [exerciseLogId, userId],
    )
    if (stampRows.length === 0) {
      await client.query('ROLLBACK')
      return { found: false, superseded: false }
    }
    if (isSupersededEdit(stampRows[0].client_edited_at, stamp)) {
      // The same two statements as `touchExerciseLogTree` in the Postgres adapter.
      await client.query(
        `UPDATE exercise_logs SET updated_at = now()
         WHERE id = $1 AND workout_session_id IN (SELECT id FROM workout_sessions WHERE user_id = $2)`,
        [exerciseLogId, userId],
      )
      await client.query(
        `UPDATE set_logs SET updated_at = now()
         WHERE exercise_log_id IN (
           SELECT el.id FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
           WHERE el.id = $1 AND ws.user_id = $2
         )`,
        [exerciseLogId, userId],
      )
      await client.query('COMMIT')
      return { found: true, superseded: true }
    }
    const clientEditedAt = stamp.kind === 'client' ? stamp.at : stamp.kind === 'server' ? new Date() : null

    // #4188 review: `user_stats.total_sets` follows the live sets, as the upload path keeps it. The row
    // is locked above, so the count before and the count after are this edit's alone. A deleted log's
    // sets are not counted.
    const countsSets = stampRows[0].deleted_at == null
    const liveSets = async () => Number((await client.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM set_logs WHERE exercise_log_id = $1 AND deleted_at IS NULL`, [exerciseLogId],
    )).rows[0].n)
    const liveBefore = countsSets ? await liveSets() : 0

    // #4632: the owner is in the statement. The lock above makes a hand-over between the read and here
    // impossible in practice; a log that is no longer this user's writes nothing and the edit rolls back.
    const updated = await client.query(
      `UPDATE exercise_logs
       SET estimated_1rm = $1, target_80 = $2, volume = $3, avg_reps = $4, client_edited_at = $6
       WHERE id = $5 AND workout_session_id IN (SELECT id FROM workout_sessions WHERE user_id = $7)`,
      [estimated1rm, target80, volume, avgReps, exerciseLogId, clientEditedAt, userId],
    )
    if (updated.rowCount !== 1) {
      await client.query('ROLLBACK')
      return { found: false, superseded: false }
    }

    // Upsert set_logs in place by (exercise_log_id, set_number) so timing/RPE data
    // recorded during the live workout survives a post-hoc weight/rep correction —
    // only weight_kg/reps/intensity_pct come from the edit dialog, everything else
    // stays untouched. Preserving the row id also stops the local-device sync pull
    // from gaining a duplicate set alongside the one it already has.
    for (let i = 0; i < weights.length; i++) {
      const intensityPct = computeIntensityPct(effectiveWeights[i], estimated1rm)
      const upserted = await client.query(
        `INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps, intensity_pct)
         SELECT $1::uuid, $2::int, $3::float8, $4::int, $5::float8
         WHERE EXISTS (
           SELECT 1 FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
           WHERE el.id = $1::uuid AND ws.user_id = $6::uuid
         )
         ON CONFLICT (exercise_log_id, set_number) DO UPDATE SET
           weight_kg = EXCLUDED.weight_kg,
           reps = EXCLUDED.reps,
           intensity_pct = EXCLUDED.intensity_pct,
           -- A set the edit brings back is a new set: it must not return with the answer it held
           -- before it was removed (#4159). A live set keeps its answer through a weight/rep edit.
           effort_vs_plan = CASE WHEN set_logs.deleted_at IS NULL THEN set_logs.effort_vs_plan END,
           effort_source = CASE WHEN set_logs.deleted_at IS NULL THEN set_logs.effort_source END,
           -- Same for the set's RPE (#4168): a plan's RPE trend reads it, so a returning set must not
           -- carry the number from the set that was removed.
           rpe = CASE WHEN set_logs.deleted_at IS NULL THEN set_logs.rpe END,
           rpe_source = CASE WHEN set_logs.deleted_at IS NULL THEN set_logs.rpe_source END,
           deleted_at = NULL`,
        [exerciseLogId, i + 1, weights[i], reps[i], intensityPct, userId],
      )
      // #4637 review: each set is written or the log is no longer this user's; then nothing of the
      // edit stands (the log update above rolls back with it).
      if (upserted.rowCount !== 1) {
        await client.query('ROLLBACK')
        return { found: false, superseded: false }
      }
    }
    // Tombstone any tail sets the edit removed (e.g. 3 sets -> 2) instead of a hard
    // DELETE — a hard delete is invisible to a device that hasn't pulled yet (SYNC-3);
    // getSyncDelta already selects set_logs.deletedAt and the local delete arm
    // (sqlite-backend.ts applyDelta) already handles it. Re-adding the set later
    // resurrects the same row via the ON CONFLICT arm above.
    await client.query(
      `UPDATE set_logs SET deleted_at = now(), effort_vs_plan = NULL, effort_source = NULL
       , rpe = NULL, rpe_source = NULL
       WHERE exercise_log_id = $1 AND set_number > $2 AND deleted_at IS NULL
         AND exercise_log_id IN (
           SELECT el.id FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
           WHERE el.id = $1 AND ws.user_id = $3
         )`,
      [exerciseLogId, weights.length, userId],
    )
    if (countsSets) {
      const delta = (await liveSets()) - liveBefore
      if (delta !== 0) {
        await client.query(
          `UPDATE user_stats SET total_sets = GREATEST(total_sets + $2, 0), updated_at = NOW() WHERE user_id = $1`,
          [userId, delta],
        )
      }
    }

    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
  dropSessionHrr(userId)   // #4338: the edit committed; a remembered recovery for this workout goes
  await repo.reconcilePersonalRecord(userId, exerciseName)
  return { found: true, superseded: false }
}

/**
 * `found: false` when the log is absent, already deleted, or not this user's — a replayed delete
 * whose confirmation never landed reads that way, and the row is gone either way.
 *
 * Issue 2721: a delete is never superseded, even when a server-side fix is newer. A fix corrects a
 * log's numbers, and deleting the log is the user's decision about the log itself, which the fix
 * does not contradict. Skipping it would also strand the phone: its local row is already
 * tombstoned, and the pull's upsert never clears a local `deleted_at`, so the two copies would
 * disagree for good.
 */
export async function deleteExerciseLogWithRepo(
  repo: WorkoutRepository,
  userId: string,
  exerciseLogId: string,
): Promise<{ found: boolean; sessionDeleted: boolean }> {
  if (!(await ownsExerciseLog(userId, exerciseLogId))) {
    // #4316: a retry of a delete whose reconcile failed. The tombstone is committed, so the log reads
    // as absent, but the personal record and the session's zone minutes may still stand. Both steps
    // are idempotent; the name and session come from the tombstoned row, and a session that is itself
    // tombstoned has its window dropped.
    const { rows: gone } = await getPool().query<{ exercise_name: string; workout_session_id: string; session_deleted: boolean; session_emptied: boolean }>(
      `SELECT el.exercise_name, el.workout_session_id, (ws.deleted_at IS NOT NULL) AS session_deleted,
              (ws.deleted_at IS NULL AND NOT ${notEmptiedWorkoutSql('ws')}) AS session_emptied
       FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
       WHERE el.id = $1 AND ws.user_id = $2 AND el.deleted_at IS NOT NULL`,
      [exerciseLogId, userId],
    )
    if (gone.length > 0) {
      dropSessionHrr(userId)   // #4338: the tombstone is committed, so the workout's set times changed
      if (gone[0].session_deleted) await repo.dropZoneMinutesForWorkoutSessions(userId, [gone[0].workout_session_id])
      if (gone[0].session_emptied) await repo.reconcileUserStats(userId)
      await repo.reconcilePersonalRecord(userId, gone[0].exercise_name)
    }
    return { found: false, sessionDeleted: false }
  }

  const db = getPool()
  const client = await db.connect()
  let workoutSessionId: string | null = null
  let exerciseName: string | null = null
  let sessionDeleted = false
  let sessionEmptied = false
  try {
    await client.query('BEGIN')
    // #5124 and #5206: the account row, then the workout row, before the log is touched
    // (docs/lift-write-lock-order.md). A finish or a set upload of this workout waits for this delete.
    await lockAccountThenWorkoutForUpdateOn(
      client, userId,
      `SELECT id FROM workout_sessions WHERE user_id = $1 AND id = (SELECT workout_session_id FROM exercise_logs WHERE id = $2)`,
      [userId, exerciseLogId],
    )

    // Capture the parent session (and exercise name, for PR reconcile below) before
    // deleting so we can remove it if this was its last exercise — otherwise a phantom
    // 0-exercise session lingers in the timeline, history counts, and AI-periodization tallies.
    const { rows } = await client.query<{ workout_session_id: string; exercise_name: string }>(
      'SELECT workout_session_id, exercise_name FROM exercise_logs WHERE id = $1',
      [exerciseLogId],
    )
    workoutSessionId = rows[0]?.workout_session_id ?? null
    exerciseName = rows[0]?.exercise_name ?? null

    const now = new Date().toISOString()
    // #4632: the owner is in each statement. A log that is no longer this user's writes nothing, and
    // the delete rolls back as a log that is not found.
    const tombstoned = await client.query(
      `UPDATE exercise_logs SET deleted_at = $2, updated_at = $2
       WHERE id = $1 AND workout_session_id IN (SELECT id FROM workout_sessions WHERE user_id = $3)`,
      [exerciseLogId, now, userId],
    )
    if (tombstoned.rowCount !== 1) {
      await client.query('ROLLBACK')
      return { found: false, sessionDeleted: false }
    }
    await client.query(
      `UPDATE set_logs SET deleted_at = $2
       WHERE exercise_log_id = $1 AND exercise_log_id IN (
         SELECT el.id FROM exercise_logs el JOIN workout_sessions ws ON ws.id = el.workout_session_id
         WHERE el.id = $1 AND ws.user_id = $3
       )`,
      [exerciseLogId, now, userId],
    )

    if (workoutSessionId) {
      const { rows: remaining } = await client.query<{ count: string }>(
        'SELECT COUNT(*)::int AS count FROM exercise_logs WHERE workout_session_id = $1 AND deleted_at IS NULL',
        [workoutSessionId],
      )
      if (Number(remaining[0]?.count ?? 0) === 0) {
        // Capture the session's program-session + start time before deleting so we can
        // keep the AI-periodization phase counter honest.
        const { rows: wsRows } = await client.query<{ session_id: string | null; plan_phase: string | null; completed_at: Date | null }>(
          'SELECT session_id, plan_phase, completed_at FROM workout_sessions WHERE id = $1',
          [workoutSessionId],
        )
        const programSessionId = wsRows[0]?.session_id ?? null
        const completedAt = wsRows[0]?.completed_at ?? null
        const planPhase = wsRows[0]?.plan_phase ?? null

        // #5206: a workout not finished keeps its row, so its next exercise can still be stored.
        // Until then every reader leaves it out (`notEmptiedWorkoutSql`), and a finish removes it.
        if (!completedAt) {
          sessionEmptied = true
        } else {
          const sessionTombstoned = await client.query('UPDATE workout_sessions SET deleted_at = $2, updated_at = $2 WHERE id = $1 AND user_id = $3', [workoutSessionId, now, userId])
          // #4637 review: the session is no longer this user's, so the log's delete does not stand either.
          if (sessionTombstoned.rowCount !== 1) {
            await client.query('ROLLBACK')
            return { found: false, sessionDeleted: false }
          }
          sessionDeleted = true

          // Completing a session increments sessions_in_phase, so deleting one must decrement
          // it — but only when the deleted session falls inside the current phase window
          // (the one rule in the canonical definition above `reconcileSessionsInPhase`) AND was actually completed (canonical definition,
          // AI-5). A session from a prior phase was already excluded from the current count, so
          // decrementing for it would under-count. Floor at 0.
          if (programSessionId) {
            await client.query(
              DECREMENT_SESSIONS_IN_PHASE_SQL,
              [userId, programSessionId, completedAt, planPhase],
            )
          }
        }
      }
    }

    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
  // #4338: any committed delete changes the workout's set times, whether or not it was the last
  // exercise, so a remembered recovery for this workout goes.
  dropSessionHrr(userId)
  // #3850: deleting the last exercise tombstones the session, which takes its window off its days.
  if (sessionDeleted && workoutSessionId) await repo.dropZoneMinutesForWorkoutSessions(userId, [workoutSessionId])
  // #5206: the workout's next exercise finds no live one and counts the workout again, so the totals
  // are re-derived here (finished workouts only) rather than left holding it once already.
  if (sessionEmptied) await repo.reconcileUserStats(userId)
  if (exerciseName) await repo.reconcilePersonalRecord(userId, exerciseName)
  return { found: true, sessionDeleted }
}
