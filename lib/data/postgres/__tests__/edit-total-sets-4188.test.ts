// #4188 review item 3: the edit path and the upload path both move `user_stats.total_sets`, so they
// must agree. An edit that tombstones tail sets takes them off; one that brings sets back or adds them
// puts them on. Real Postgres (skips without DATABASE_URL); made-up user and lift; no model call.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'

import { testId } from '@/lib/__tests__/test-ids'
const canRun = !!process.env.DATABASE_URL
const USER = testId('00000000-0000-4000-8000-000000004189')
const TZ = 'Australia/Brisbane'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER, timezone: TZ } })) }))

describe.skipIf(!canRun)('edit and upload agree on total_sets (#4188)', () => {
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
      [USER, `edit-total-${USER}@example.com`, TZ],
    )
  })
  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM user_stats WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  const totalSets = async () => Number((await pool.query(`SELECT total_sets FROM user_stats WHERE user_id = $1`, [USER])).rows[0]?.total_sets ?? 0)
  const liveCount = async (id: string) => Number((await pool.query(
    `SELECT COUNT(*)::int AS n FROM set_logs WHERE exercise_log_id = $1 AND deleted_at IS NULL`, [id])).rows[0].n)

  it('4 sets, an edit to 2, then an upload of 4: the counter reads the 4 real sets', async () => {
    const workoutSessionId = randomUUID(), exerciseLogId = randomUUID()
    const setLogIds = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    const payload = (n: number) => ({
      sessionName: 'Edit Total Test', exercise: 'Edit Total Bench', weights: Array(n).fill(60), sets: n,
      reps: Array(n).fill(8), workoutSessionId, exerciseLogId, setLogIds: setLogIds.slice(0, n),
    })
    const start = await totalSets()
    await logExerciseFromPayload(USER, payload(4), TZ)
    expect(await totalSets()).toBe(start + 4)

    await edit(repo, USER, { exerciseLogId, weights: [60, 60], reps: [8, 8] })
    expect(await liveCount(exerciseLogId)).toBe(2)
    expect(await totalSets()).toBe(start + 2)

    await logExerciseFromPayload(USER, payload(4), TZ)
    expect(await liveCount(exerciseLogId)).toBe(4)
    expect(await totalSets()).toBe(start + 4)

    // an edit that adds a fifth set puts it on, and a repeat of the same edit changes nothing
    await edit(repo, USER, { exerciseLogId, weights: [60, 60, 60, 60, 60], reps: [8, 8, 8, 8, 8] })
    expect(await totalSets()).toBe(start + 5)
    await edit(repo, USER, { exerciseLogId, weights: [60, 60, 60, 60, 60], reps: [8, 8, 8, 8, 8] })
    expect(await totalSets()).toBe(start + 5)
  })
})
