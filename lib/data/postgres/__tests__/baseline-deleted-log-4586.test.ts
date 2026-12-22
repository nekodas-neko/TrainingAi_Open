// #4586 item 1: a soft-deleted exercise log supplies no baseline anchor and does not count toward
// completing the baseline. Real Postgres (skips without DATABASE_URL); no model call; made-up lifts.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000004586'

describe.skipIf(!canRun)('baseline anchors read live exercise logs only (#4586)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
       ON CONFLICT (id) DO NOTHING`, [USER, 'baseline-4586@example.com'])
  })
  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM programs WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })
  beforeEach(async () => { await pool.query(`DELETE FROM programs WHERE user_id = $1`, [USER]) })

  async function seed(names: string[]) {
    const { rows: [p] } = await pool.query(
      `INSERT INTO programs (user_id, name, is_active) VALUES ($1, 'P-4586', true) RETURNING id`, [USER])
    const { rows: [ps] } = await pool.query(
      `INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'S-4586', 0) RETURNING id`, [p.id])
    for (const [i, name] of names.entries()) {
      await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position) VALUES ($1, $2, $3)`, [ps.id, name, i])
    }
    await repo.ensureSessionPeriodization(USER, ps.id)
    return ps.id as string
  }
  async function workout(sessionId: string, logs: { name: string; rm: number; deleted?: boolean }[]) {
    const ws = await repo.createWorkoutSession(USER, sessionId, 'S-4586', new Date())
    for (const l of logs) {
      await pool.query(
        `INSERT INTO exercise_logs (workout_session_id, exercise_name, estimated_1rm, logged_at, deleted_at)
         VALUES ($1, $2, $3, now(), ${l.deleted ? 'now()' : 'NULL'})`, [ws.id, l.name, l.rm])
    }
    return ws.id
  }

  it('the reader returns live logs only', async () => {
    const sid = await seed(['Lift A', 'Lift B'])
    const wsId = await workout(sid, [{ name: 'Lift A', rm: 100 }, { name: 'Lift B', rm: 80, deleted: true }])
    expect(await repo.getSessionExercise1rms(USER, wsId)).toEqual([{ exerciseName: 'Lift A', estimated1rm: 100 }])
  })

  it('finishing the workout anchors the live lift, and the deleted one does not complete the baseline', async () => {
    const sid = await seed(['Lift A', 'Lift B'])
    const wsId = await workout(sid, [{ name: 'Lift A', rm: 100 }, { name: 'Lift B', rm: 80, deleted: true }])
    const { completeWorkoutFromPayload } = await import('@trainingai/shared/workout/complete-workout')
    await completeWorkoutFromPayload(USER, { workoutSessionId: wsId })
    const deadline = Date.now() + 10_000
    let st = await repo.getSessionPeriodization(USER, sid)
    while (Object.keys(st?.baseline1rm ?? {}).length < 1 && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 10))
      st = await repo.getSessionPeriodization(USER, sid)
    }
    expect(Object.keys(st?.baseline1rm ?? {})).toHaveLength(1)
    expect(st?.baselineComplete).toBe(false)
    expect(st?.phase).toBe('baseline')
  })
})
