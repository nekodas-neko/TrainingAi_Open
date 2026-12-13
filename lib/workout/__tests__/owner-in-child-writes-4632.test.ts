// #4632 — the owner is in the child writes too. Same method as owner-in-write-4601/4621: the session
// changes hands BETWEEN the ownership read and a write (done on the same connection, right before the
// write runs), and the write must then touch nothing. Real Postgres, two made-up accounts, no model call.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const A = '00000000-0000-4000-8000-0000046320a1'
const B = '00000000-0000-4000-8000-0000046320b2'
const id = (n: number) => `00000000-0000-4000-9000-${String(4632_000 + n).padStart(12, '0')}`
const WS = id(1), EL = id(2), SL1 = id(3), SL2 = id(4), SL3 = id(5)

describe.skipIf(!canRun)('the owner is in the workout child writes (#4632)', () => {
  let pool: import('pg').Pool
  const dump = async (q: string, p: unknown[] = []) => JSON.stringify((await pool.query(q, p)).rows)

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    for (const [u, n] of [[A, 'a'], [B, 'b']]) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x','Australia/Brisbane')`, [u, `owner-child-4632-${n}@example.com`])
    }
  })
  afterAll(async () => {
    if (!pool) return
    for (const u of [A, B]) await pool.query(`DELETE FROM users WHERE id = $1`, [u])
  })
  beforeEach(async () => {
    await pool.query(`DELETE FROM workout_sessions WHERE id = $1`, [WS])
    await pool.query(`INSERT INTO workout_sessions (id, user_id, session_name, started_at) VALUES ($1,$2,'Owner Day','2026-12-01T00:00:00Z')`, [WS, A])
    await pool.query(`INSERT INTO exercise_logs (id, workout_session_id, exercise_name, logged_at, muscle_groups) VALUES ($1,$2,'Owner Curl','2026-12-01T01:00:00Z',ARRAY['biceps'])`, [EL, WS])
    for (const [sid, n] of [[SL1, 1], [SL2, 2], [SL3, 3]] as const) {
      await pool.query(`INSERT INTO set_logs (id, exercise_log_id, set_number, weight_kg, reps) VALUES ($1,$2,$3,20,10)`, [sid, EL, n])
    }
  })

  const live = async () => dump(
    `SELECT (SELECT count(*)::int FROM exercise_logs WHERE id = $1 AND deleted_at IS NULL) AS logs,
            (SELECT count(*)::int FROM set_logs WHERE exercise_log_id = $1 AND deleted_at IS NULL) AS sets`, [EL])

  // Runs `fn` on one connection inside a transaction. `before` fires on that connection right before the
  // first statement whose text contains `when`, so the change lands between the read and that write.
  async function inTx<T>(when: string | null, before: string, fn: (c: Pick<import('pg').PoolClient, 'query'>) => Promise<T>): Promise<T> {
    const c = await pool.connect()
    let armed = when != null
    const wrapped = {
      query: (async (text: string, params?: unknown[]) => {
        if (armed && typeof text === 'string' && text.includes(when!)) { armed = false; await c.query(before, [B, WS]) }
        return c.query(text, params)
      }) as import('pg').PoolClient['query'],
    }
    try { await c.query('BEGIN'); const out = await fn(wrapped); await c.query('COMMIT'); return out }
    catch (e) { await c.query('ROLLBACK'); throw e }
    finally { c.release() }
  }

  describe('tombstoneWorkoutSessionInTx', () => {
    it('healthy: tombstones the session, its log and every set', async () => {
      const { tombstoneWorkoutSessionInTx } = await import('@/lib/workout/delete-session')
      const r = await inTx(null, '', c => tombstoneWorkoutSessionInTx(c, A, WS, new Date().toISOString()))
      expect(r?.written).toMatchObject({ sessions: 1, exerciseLogs: 1, setLogs: 3 })
      expect(await live()).toBe('[{"logs":0,"sets":0}]')
    })
    it('the session changes hands before the exercise-log write: the log and its sets are untouched', async () => {
      const { tombstoneWorkoutSessionInTx } = await import('@/lib/workout/delete-session')
      // After the session's own update, before the log update: the session is now B's.
      const r = await inTx('UPDATE exercise_logs SET deleted_at', `UPDATE workout_sessions SET user_id = $1 WHERE id = $2`, c => tombstoneWorkoutSessionInTx(c, A, WS, new Date().toISOString()))
      expect(r?.written).toMatchObject({ exerciseLogs: 0, setLogs: 0 })
      expect(await live()).toBe('[{"logs":1,"sets":3}]')
    })
    it('the session changes hands before the set write: the sets are untouched', async () => {
      const { tombstoneWorkoutSessionInTx } = await import('@/lib/workout/delete-session')
      const r = await inTx('UPDATE set_logs SET deleted_at', `UPDATE workout_sessions SET user_id = $1 WHERE id = $2`, c => tombstoneWorkoutSessionInTx(c, A, WS, new Date().toISOString()))
      expect(r?.written).toMatchObject({ setLogs: 0 })
      expect(await dump(`SELECT count(*)::int AS n FROM set_logs WHERE exercise_log_id = $1 AND deleted_at IS NULL`, [EL])).toBe('[{"n":3}]')
    })
    it('the session changes hands before its own update: nothing is written and the caller gets null', async () => {
      const { tombstoneWorkoutSessionInTx } = await import('@/lib/workout/delete-session')
      const r = await inTx('UPDATE workout_sessions SET deleted_at', `UPDATE workout_sessions SET user_id = $1 WHERE id = $2`, c => tombstoneWorkoutSessionInTx(c, A, WS, new Date().toISOString()))
      expect(r).toBeNull()
      expect(await live()).toBe('[{"logs":1,"sets":3}]')
    })
  })
})
