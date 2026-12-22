// #4666: a set log's session must belong to the caller. Real Postgres (skips without DATABASE_URL);
// no model call; two made-up accounts.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const A = '00000000-0000-4000-8000-0000046660a1'
const B = '00000000-0000-4000-8000-0000046660b2'
const TZ = 'Australia/Brisbane'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: A, timezone: TZ } })) }))

describe.skipIf(!canRun)('a set log is written only into the caller\'s own session (#4666)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    for (const [u, n] of [[A, 'a'], [B, 'b']]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`,
        [u, `set-owner-4666-${n}@example.com`, TZ])
    }
  })
  afterAll(async () => {
    if (!canRun) return
    for (const u of [A, B]) {
      await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [u])
      await pool.query(`DELETE FROM user_stats WHERE user_id = $1`, [u])
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
    }
  })

  const stats = async (u: string) => {
    const r = (await pool.query(`SELECT total_sessions, total_volume_kg, total_sets FROM user_stats WHERE user_id = $1`, [u])).rows[0]
    return { sessions: Number(r?.total_sessions ?? 0), volume: Number(r?.total_volume_kg ?? 0), sets: Number(r?.total_sets ?? 0) }
  }
  const newSession = async (u: string) => (await pool.query(
    `INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1, 'Owner', now()) RETURNING id`, [u])).rows[0].id as string
  const write = (user: string, sessionId: string, logId: string, setId = randomUUID()) => repo.logExerciseAndSets(user, {
    workoutSessionId: sessionId, exerciseName: 'Owner Lift', exerciseLogId: logId, muscleGroups: [],
    loggedAt: new Date(), volume: 100,
  } as never, [{ id: setId, setNumber: 1, weightKg: 50, reps: 2, useFor1rm: true } as never])
  const rows = async (logId: string) => ({
    logs: Number((await pool.query(`SELECT COUNT(*) FROM exercise_logs WHERE id = $1`, [logId])).rows[0].count),
    sets: Number((await pool.query(`SELECT COUNT(*) FROM set_logs WHERE exercise_log_id = $1`, [logId])).rows[0].count),
  })

  it('another account\'s log aimed at this session writes nothing and answers not found', async () => {
    const sess = await newSession(A)
    const bSess = await newSession(B)
    await write(A, sess, randomUUID())
    const beforeA = await stats(A), beforeB = await stats(B)
    const logId = randomUUID()
    await expect(write(B, sess, logId)).rejects.toMatchObject({ name: 'NotFoundError' })
    expect(await rows(logId)).toEqual({ logs: 0, sets: 0 })
    expect(await stats(A)).toEqual(beforeA)
    expect(await stats(B)).toEqual(beforeB)
    expect(bSess).toBeTruthy()
  })

  it('a log aimed at a session that does not exist writes nothing', async () => {
    const logId = randomUUID()
    await expect(write(A, randomUUID(), logId)).rejects.toMatchObject({ name: 'NotFoundError' })
    expect(await rows(logId)).toEqual({ logs: 0, sets: 0 })
  })

  it('a replay cannot re-file the caller\'s own log under another account\'s session', async () => {
    const mine = await newSession(A), theirs = await newSession(B)
    const logId = randomUUID(), setId = randomUUID()
    await write(A, mine, logId, setId)
    await expect(write(A, theirs, logId, setId)).rejects.toMatchObject({ name: 'NotFoundError' })
    const r = await pool.query(`SELECT workout_session_id FROM exercise_logs WHERE id = $1`, [logId])
    expect(r.rows[0].workout_session_id).toBe(mine)
  })

  it('a replay with no sets cannot move the caller\'s own log into another account\'s session either', async () => {
    // With no sets there is no set-ownership check to stop it, so only the session owner check does.
    const mine = await newSession(A), theirs = await newSession(B)
    const logId = randomUUID()
    await write(A, mine, logId)
    const beforeA = await stats(A), beforeB = await stats(B)
    await expect(repo.logExerciseAndSets(A, {
      workoutSessionId: theirs, exerciseName: 'Owner Lift', exerciseLogId: logId, muscleGroups: [],
      loggedAt: new Date(), volume: 0,
    } as never, [])).rejects.toMatchObject({ name: 'NotFoundError' })
    const r = await pool.query(`SELECT workout_session_id FROM exercise_logs WHERE id = $1`, [logId])
    expect(r.rows[0].workout_session_id).toBe(mine)
    expect(await stats(A)).toEqual(beforeA)
    expect(await stats(B)).toEqual(beforeB)
  })

  it('the owner\'s own new log and replay still work and count once', async () => {
    const sess = await newSession(A)
    const before = await stats(A)
    const logId = randomUUID(), setId = randomUUID()
    const first = await write(A, sess, logId, setId)
    const again = await write(A, sess, logId, setId)
    expect(first.inserted).toBe(true)
    expect(again.inserted).toBe(false)
    const after = await stats(A)
    expect(after.sessions - before.sessions).toBe(1)
    expect(after.sets - before.sets).toBe(1)
    expect(after.volume - before.volume).toBe(100)
  })

  it('a new log or a replay aimed at the caller\'s own deleted workout writes nothing and answers not found (#4671)', async () => {
    const sess = await newSession(A)
    const logId = randomUUID(), setId = randomUUID()
    await write(A, sess, logId, setId)
    await pool.query(`UPDATE workout_sessions SET deleted_at = now() WHERE id = $1`, [sess])
    const before = await stats(A)
    const newLogId = randomUUID()
    await expect(write(A, sess, newLogId)).rejects.toMatchObject({ name: 'NotFoundError' })
    expect(await rows(newLogId)).toEqual({ logs: 0, sets: 0 })
    await expect(write(A, sess, logId, setId)).rejects.toMatchObject({ name: 'NotFoundError' })
    expect(await rows(logId)).toEqual({ logs: 1, sets: 1 })
    expect(await stats(A)).toEqual(before)
  })
})
