// #4168 item 2: a set an edit removes, or brings back, does not keep its `rpe` / `rpe_source`.
// Real Postgres (skips without DATABASE_URL); fake users and lifts only; no model call.
//
// Who reads a set's rpe: `getSetLogsForSessions` (periodization slice, deleted sets skipped) feeds the
// RPE trend that plans read (`rpeTrendFromSets` -> signals / autoregulation), and `/api/exercise-history`
// reads it for `rpeDelta`. So a resurrected set's old rpe could reach a plan's trend. Stored sets that
// carry such an rpe today: not counted (no production read from a cloud session).
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'

import { testId } from '@/lib/__tests__/test-ids'
const canRun = !!process.env.DATABASE_URL
const USER = testId('00000000-0000-4000-8000-000000004169')
const TZ = 'Australia/Brisbane'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER, timezone: TZ } })) }))

describe.skipIf(!canRun)('an edit that removes or restores a set clears its rpe (#4168)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let logExerciseFromPayload: typeof import('@trainingai/shared/workout/log-exercise').logExerciseFromPayload
  let edit: typeof import('@/lib/workout/exercise-log-edits-core').editExerciseLogWithRepo

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    ;({ logExerciseFromPayload } = await import('@trainingai/shared/workout/log-exercise'))
    ;({ editExerciseLogWithRepo: edit } = await import('@/lib/workout/exercise-log-edits-core'))
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    pool = getPool()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [USER, `edit-rpe-${USER}@example.com`, TZ],
    )
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  const upload = async () => {
    const id = { workoutSessionId: randomUUID(), exerciseLogId: randomUUID(), setLogIds: [randomUUID(), randomUUID(), randomUUID()] }
    await logExerciseFromPayload(USER, {
      sessionName: 'Edit Rpe Test', exercise: 'Edit Rpe Bench', weights: [60, 60, 60], sets: 3, reps: [8, 8, 8],
      rpeValues: [6, 7, 9], rpeSources: ['rated', 'rated', 'rated'] as ('rated')[], ...id,
    }, TZ)
    return id
  }
  const rows = async (exerciseLogId: string) => (await pool.query(
    `SELECT set_number, rpe, rpe_source, deleted_at FROM set_logs WHERE exercise_log_id = $1 ORDER BY set_number`,
    [exerciseLogId])).rows as { set_number: number; rpe: number | null; rpe_source: string | null; deleted_at: Date | null }[]

  it('a set removed by an edit and added back by the next does not return with the old rpe', async () => {
    const id = await upload()
    await edit(repo, USER, { exerciseLogId: id.exerciseLogId, weights: [60, 60], reps: [8, 8] })
    const removed = (await rows(id.exerciseLogId)).find(r => r.set_number === 3)!
    expect(removed.deleted_at).not.toBeNull()
    expect([removed.rpe, removed.rpe_source]).toEqual([null, null])
    await edit(repo, USER, { exerciseLogId: id.exerciseLogId, weights: [60, 60, 60], reps: [8, 8, 8] })
    expect((await rows(id.exerciseLogId)).map(r => [r.set_number, r.rpe, r.rpe_source, r.deleted_at])).toEqual([
      [1, 6, 'rated', null], [2, 7, 'rated', null], [3, null, null, null],
    ])
  })

  it('a tombstoned set that still holds an rpe (stored before this fix) loses it when an edit restores it', async () => {
    const id = await upload()
    await pool.query(`UPDATE set_logs SET deleted_at = now() WHERE exercise_log_id = $1 AND set_number = 3`, [id.exerciseLogId])
    await edit(repo, USER, { exerciseLogId: id.exerciseLogId, weights: [60, 60, 60], reps: [8, 8, 8] })
    const third = (await rows(id.exerciseLogId)).find(r => r.set_number === 3)!
    expect([third.rpe, third.rpe_source, third.deleted_at]).toEqual([null, null, null])
  })

  it('an edit of a live set keeps its rpe', async () => {
    const id = await upload()
    await edit(repo, USER, { exerciseLogId: id.exerciseLogId, weights: [62.5, 60, 57.5], reps: [8, 8, 8] })
    expect((await rows(id.exerciseLogId)).map(r => [r.rpe, r.rpe_source])).toEqual([[6, 'rated'], [7, 'rated'], [9, 'rated']])
  })
})
