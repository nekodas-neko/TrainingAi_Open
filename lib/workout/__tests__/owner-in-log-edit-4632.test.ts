// #4632 — exercise-log-edits-core carries the owner in its writes. The log changes hands AFTER the
// locked ownership read and BEFORE a write (on another connection, right before the statement runs);
// the write must then touch nothing and the edit rolls back. Real Postgres, made-up accounts, no model call.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const arm = vi.hoisted(() => ({ when: null as string | null, run: null as null | (() => Promise<unknown>) }))

vi.mock('@/lib/data/postgres/client', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data/postgres/client')>()
  const wrap = (c: { query: (...a: unknown[]) => Promise<unknown> }) => new Proxy(c, {
    get(t, p) {
      if (p === 'query') return async (text: unknown, ...rest: unknown[]) => {
        if (arm.when && typeof text === 'string' && text.includes(arm.when)) { const run = arm.run; arm.when = null; arm.run = null; await run?.() }
        return t.query(text, ...rest)
      }
      const v = Reflect.get(t, p); return typeof v === 'function' ? v.bind(t) : v
    },
  })
  return {
    ...actual,
    getPool: () => {
      const pool = actual.getPool()
      return new Proxy(pool, {
        get(t, p) {
          if (p === 'connect') return async () => wrap(await t.connect() as never)
          const v = Reflect.get(t, p); return typeof v === 'function' ? v.bind(t) : v
        },
      })
    },
  }
})

const canRun = !!process.env.DATABASE_URL
const A = '00000000-0000-4000-8000-0000046321a1'
const B = '00000000-0000-4000-8000-0000046321b2'
const id = (n: number) => `00000000-0000-4000-9000-${String(4632_100 + n).padStart(12, '0')}`
const WS = id(1), EL = id(2)

/** The statement that takes the workout row for an exercise delete. */
const DELETE_LOCK = 'SELECT id FROM workout_sessions WHERE user_id = $1 AND id ='

describe.skipIf(!canRun)('the owner is in the log edit writes (#4632)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let edit: typeof import('@/lib/workout/exercise-log-edits-core').editExerciseLogWithRepo
  const dump = async (q: string, p: unknown[] = []) => JSON.stringify((await pool.query(q, p)).rows)
  const state = () => dump(
    `SELECT (SELECT volume FROM exercise_logs WHERE id = $1) AS vol,
            (SELECT json_agg(json_build_array(set_number, weight_kg, deleted_at IS NULL) ORDER BY set_number) FROM set_logs WHERE exercise_log_id = $1) AS sets`, [EL])
  const flip = () => pool.query(`UPDATE workout_sessions SET user_id = $1 WHERE id = $2`, [B, WS])

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    ;({ editExerciseLogWithRepo: edit } = await import('@/lib/workout/exercise-log-edits-core'))
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    for (const [u, n] of [[A, 'a'], [B, 'b']]) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x','Australia/Brisbane')`, [u, `owner-edit-4632-${n}@example.com`])
    }
  })
  afterAll(async () => {
    arm.when = null
    if (!pool) return
    for (const u of [A, B]) await pool.query(`DELETE FROM users WHERE id = $1`, [u])
  })
  beforeEach(async () => {
    arm.when = null; arm.run = null
    await pool.query(`DELETE FROM workout_sessions WHERE id = $1`, [WS])
    await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at) VALUES ($1,$2,'Owner Day','2026-12-01T00:00:00Z')`, [WS, A])
    await pool.query(`INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, muscle_groups, volume) VALUES ($1,$2,'Owner Curl 4632','2026-12-01T01:00:00Z',ARRAY['biceps'],0)`, [EL, WS])
    for (const n of [1, 2, 3]) await pool.query(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1,$2,20,10)`, [EL, n])
  })

  it('healthy: the edit rewrites the sets and tombstones the tail', async () => {
    const r = await edit(repo, A, { exerciseLogId: EL, weights: [30, 30], reps: [8, 8] })
    expect(r).toEqual({ found: true, superseded: false })
    const s = JSON.parse(await state())[0]
    expect(s.sets).toEqual([[1, 30, true], [2, 30, true], [3, 20, false]])
  })
  it('the log changes hands before the log update: nothing is written', async () => {
    const before = await state()
    arm.when = 'UPDATE exercise_logs\n       SET estimated_1rm'; arm.run = flip
    expect(await edit(repo, A, { exerciseLogId: EL, weights: [30, 30], reps: [8, 8] })).toEqual({ found: false, superseded: false })
    expect(await state()).toBe(before)
  })
  it('the log changes hands before the set upsert: no set is written', async () => {
    const before = await state()
    arm.when = 'INSERT INTO set_logs'; arm.run = flip
    // #4637 review: the answer is not found and the log update rolls back with it.
    expect(await edit(repo, A, { exerciseLogId: EL, weights: [30, 30, 30, 30], reps: [8, 8, 8, 8] })).toEqual({ found: false, superseded: false })
    expect(await state()).toBe(before)
    expect(await dump(`SELECT count(*)::int AS n FROM set_logs WHERE exercise_log_id = $1`, [EL])).toBe('[{"n":3}]')
    expect(JSON.parse(await state())[0].sets.map((x: unknown[]) => x[1])).toEqual(JSON.parse(before)[0].sets.map((x: unknown[]) => x[1]))
  })
  it('the log changes hands before the tail tombstone: the tail sets stay live', async () => {
    arm.when = 'UPDATE set_logs SET deleted_at = now()'; arm.run = flip
    await edit(repo, A, { exerciseLogId: EL, weights: [30], reps: [8] })
    expect(await dump(`SELECT count(*)::int AS n FROM set_logs WHERE exercise_log_id = $1 AND deleted_at IS NULL`, [EL])).toBe('[{"n":3}]')
  })

  it('a delete: the log changes hands before the delete, nothing is written', async () => {
    const pool = (await import('@/lib/data/postgres/client')).getPool()
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    const { deleteExerciseLogWithRepo } = await import('@/lib/workout/exercise-log-edits-core')
    await pool.query(`DELETE FROM workout_sessions WHERE id = $1`, [WS])
    await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at) VALUES ($1,$2,'Owner Day','2026-12-01T00:00:00Z')`, [WS, A])
    await pool.query(`INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, muscle_groups) VALUES ($1,$2,'Owner Curl 4632','2026-12-01T01:00:00Z',ARRAY['biceps'])`, [EL, WS])
    await pool.query(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1,1,20,10)`, [EL])
    // Just before the workout lock (#5206): once it is held the row cannot change hands.
    arm.when = DELETE_LOCK
    arm.run = () => pool.query(`UPDATE workout_sessions SET user_id = $1 WHERE id = $2`, [B, WS])
    expect(await deleteExerciseLogWithRepo(repo, A, EL)).toEqual({ found: false, sessionDeleted: false })
    const { rows } = await pool.query(`SELECT (SELECT deleted_at FROM exercise_logs WHERE id=$1) AS el, (SELECT count(*)::int FROM set_logs WHERE exercise_log_id=$1 AND deleted_at IS NULL) AS sets`, [EL])
    expect(rows[0]).toEqual({ el: null, sets: 1 })
  })

  it('a delete of the last log: the session changes hands before the delete takes it, nothing is written (#4637 review)', async () => {
    const pool = (await import('@/lib/data/postgres/client')).getPool()
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    const { deleteExerciseLogWithRepo } = await import('@/lib/workout/exercise-log-edits-core')
    // Finished: only a finished workout is tombstoned with its last log (#5206).
    await pool.query(`DELETE FROM workout_sessions WHERE id = $1`, [WS])
    await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at, completed_at) VALUES ($1,$2,'Owner Day','2026-12-01T00:00:00Z','2026-12-01T02:00:00Z')`, [WS, A])
    await pool.query(`INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, muscle_groups) VALUES ($1,$2,'Owner Curl 4632','2026-12-01T01:00:00Z',ARRAY['biceps'])`, [EL, WS])
    await pool.query(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1,1,20,10)`, [EL])
    arm.when = DELETE_LOCK
    arm.run = () => pool.query(`UPDATE workout_sessions SET user_id = $1 WHERE id = $2`, [B, WS])
    expect(await deleteExerciseLogWithRepo(repo, A, EL)).toEqual({ found: false, sessionDeleted: false })
    const { rows } = await pool.query(`SELECT (SELECT deleted_at FROM exercise_logs WHERE id=$1) AS el, (SELECT count(*)::int FROM set_logs WHERE exercise_log_id=$1 AND deleted_at IS NULL) AS sets, (SELECT deleted_at FROM workout_sessions WHERE id=$2) AS ws`, [EL, WS])
    expect(rows[0]).toEqual({ el: null, sets: 1, ws: null })
  })
})
