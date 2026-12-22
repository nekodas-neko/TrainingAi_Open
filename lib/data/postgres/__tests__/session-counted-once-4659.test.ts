// #4659: several different new logs of one fresh workout, written at once, count the session once.
// Real Postgres (skips without DATABASE_URL); no model call; made-up user and lifts.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000046592'
const TZ = 'Australia/Brisbane'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER, timezone: TZ } })) }))

describe.skipIf(!canRun)('a workout is counted once however many logs arrive at once (#4659)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
      [USER, 'session-once-4659@example.com', TZ])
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
  const newSession = async () => (await pool.query(
    `INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1, 'Once', now()) RETURNING id`, [USER])).rows[0].id as string

  const logsAtOnce = (sessionId: string, n: number) => Promise.all(Array.from({ length: n }, (_, i) =>
    repo.logExerciseAndSets(USER, {
      workoutSessionId: sessionId, exerciseName: `Once Lift ${i}`, exerciseLogId: randomUUID(), muscleGroups: [],
      loggedAt: new Date(), volume: 100 * (i + 1), estimated1rm: 100, target80: 80,
    } as never, [
      { id: randomUUID(), setNumber: 1, weightKg: 50, reps: 5, useFor1rm: true } as never,
      { id: randomUUID(), setNumber: 2, weightKg: 50, reps: 5, useFor1rm: true } as never,
    ])))

  it.each([1, 2, 3])('five different logs at once add one session, and the sums (run %i)', async () => {
    const before = await stats()
    const sessionId = await newSession()
    await logsAtOnce(sessionId, 5)
    const after = await stats()
    expect(after.sessions - before.sessions).toBe(1)
    expect(after.volume - before.volume).toBe(100 + 200 + 300 + 400 + 500)
    expect(after.sets - before.sets).toBe(10)
  })

  it('a second workout still adds one', async () => {
    const before = await stats()
    await logsAtOnce(await newSession(), 3)
    await logsAtOnce(await newSession(), 3)
    expect((await stats()).sessions - before.sessions).toBe(2)
  })

  it('a replay of a stored log does not wait on the session row, so it cannot deadlock with a workout delete', async () => {
    // `deleteWorkoutSession` locks the session row and then the session's logs. A replay already holds
    // its log row (the upsert's update), so it must not then ask for the session row. Hold the session
    // row the way the delete does and check the replay finishes without waiting on it.
    const sessionId = await newSession()
    const exerciseLogId = randomUUID()
    const write = () => repo.logExerciseAndSets(USER, {
      workoutSessionId: sessionId, exerciseName: 'Replay Lift', exerciseLogId, muscleGroups: [],
      loggedAt: new Date(), volume: 250, estimated1rm: 100, target80: 80,
    } as never, [{ id: exerciseLogId.replace(/.$/, 'f'), setNumber: 1, weightKg: 50, reps: 5, useFor1rm: true } as never])
    await write()
    const before = await stats()
    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      await holder.query(`UPDATE workout_sessions SET deleted_at = deleted_at WHERE id = $1`, [sessionId])
      const outcome = await Promise.race([
        write().then(() => 'finished', (e: Error) => `failed: ${e.message}`),
        new Promise<string>(resolve => setTimeout(() => resolve('waited on the session row'), 3000)),
      ])
      expect(outcome).toBe('finished')
      // The delete's next step, the session's logs, is not blocked by the replay either.
      await holder.query(`UPDATE exercise_logs SET deleted_at = deleted_at WHERE workout_session_id = $1`, [sessionId])
      await holder.query('COMMIT')
    } catch (e) {
      await holder.query('ROLLBACK').catch(() => {})
      throw e
    } finally {
      holder.release()
    }
    expect(await stats()).toEqual(before)
  })
})
