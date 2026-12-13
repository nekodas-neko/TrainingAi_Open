// #4586 item 2: two copies of one set log sent at the same instant add to `user_stats` once.
// Real Postgres (skips without DATABASE_URL); no model call; made-up user and lift.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000045862'
const TZ = 'Australia/Brisbane'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER, timezone: TZ } })) }))

describe.skipIf(!canRun)('a double send is counted once in the lifetime totals (#4586)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [USER, 'double-4586@example.com', TZ])
  })
  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM user_stats WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  const stats = async () => {
    const r = (await pool.query(`SELECT total_sessions, total_volume_kg, total_sets FROM user_stats WHERE user_id = $1`, [USER])).rows[0]
    return { sessions: Number(r?.total_sessions ?? 0), volume: Number(r?.total_volume_kg ?? 0), sets: Number(r?.total_sets ?? 0) }
  }

  it('two identical writes at once store the log once and add the totals once', async () => {
    const { rows: [ws] } = await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1, 'Double', now()) RETURNING id`, [USER])
    const before = await stats()
    const exerciseLogId = randomUUID()
    const setId = randomUUID()
    const write = () => repo.logExerciseAndSets(USER, {
      workoutSessionId: ws.id, exerciseName: 'Double Lift', exerciseLogId, muscleGroups: [],
      loggedAt: new Date(), volume: 600, estimated1rm: 100, target80: 80,
    } as never, [{ id: setId, setNumber: 1, weightKg: 100, reps: 6, useFor1rm: true } as never])
    const results = await Promise.all([write(), write()])
    expect(results.filter(r => r.inserted).length).toBe(1)
    const logs = await pool.query(`SELECT 1 FROM exercise_logs WHERE id = $1`, [exerciseLogId])
    expect(logs.rowCount).toBe(1)
    const after = await stats()
    expect(after.volume - before.volume).toBe(600)
    expect(after.sets - before.sets).toBe(1)
    expect(after.sessions - before.sessions).toBe(1)
  })
})
