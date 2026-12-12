/**
 * #4162 item 2: a Coach swap that creates a library exercise takes the person's `users` row (a key-share lock)
 * BEFORE the program, so it climbs the same ladder as an account deletion (user row, then programs).
 *
 * Before: the apply held the program and then inserted a library row naming the user (`created_by`, a key-share
 * lock on `users`). A deletion of that account held the user row (`FOR UPDATE`) and then wanted the person's
 * programs: each held what the other wanted, Postgres ended it with 40P01 after ~1 s. Driven here with two
 * connections: the "deletion" is a raw transaction that takes the user row, waits until the Coach apply is queued,
 * then takes the programs and deletes the user, as `slices/account-deletion.ts` does.
 *
 * Real Postgres only (DATABASE_URL). A fresh user, program and names per run, removed in `afterAll`.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()
const TAG = U.slice(0, 8)
const OLD = `Q4162 Old ${TAG}`
const NEW_A = `Q4162 New A ${TAG}`
const NEW_B = `Q4162 New B ${TAG}`

const code = (e: unknown): string | undefined => {
  for (let x: unknown = e, i = 0; x && typeof x === 'object' && i < 5; x = (x as { cause?: unknown }).cause, i++) {
    const c = (x as { code?: unknown }).code
    if (typeof c === 'string') return c
  }
  return undefined
}

describe.skipIf(!canRun)('a Coach swap that creates a library row, against an account deletion (#4162)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let handler: typeof import('@/lib/coach/domains/session-exercise').sessionExerciseHandler
  let programId = ''
  let targetId = ''
  let oldLib = ''

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    handler = (await import('@/lib/coach/domains/session-exercise')).sessionExerciseHandler
    oldLib = (await pool.query(
      `INSERT INTO exercise_library (name, equipment, muscles) VALUES ($1, ARRAY['barbell'], '[{"muscle":"quads","role":"main"}]'::jsonb) RETURNING id`, [OLD])).rows[0].id
  })

  afterAll(async () => {
    if (!pool) return
    await pool.query(`DELETE FROM users WHERE id = $1`, [U]).catch(() => undefined)
    await pool.query(`DELETE FROM exercise_library WHERE name = ANY($1)`, [[OLD, NEW_A, NEW_B]]).catch(() => undefined)
  })

  /** An admin (the create-on-swap path is admin-gated), a program and one slot holding OLD. */
  const seed = async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`DELETE FROM exercise_library WHERE name = ANY($1)`, [[NEW_A, NEW_B]])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, is_admin) VALUES ($1,$2,'x','Australia/Brisbane',true)`, [U, `q4162-${U}@example.com`])
    programId = (await pool.query(`INSERT INTO programs (user_id, name, phase_mode, is_active, training_goal) VALUES ($1,'Swap lock order','ai_dynamic',false,'strength') RETURNING id`, [U])).rows[0].id
    const sess = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Day',0) RETURNING id`, [programId])).rows[0].id
    targetId = (await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, exercise_id, position, exercise_role, muscle_groups) VALUES ($1,$2,$3,0,'primary','{quadriceps}') RETURNING id`, [sess, OLD, oldLib])).rows[0].id
  }
  const swap = (to: string) => [
    { id: 'c1', field: 'exerciseName', from: OLD, to },
    { id: 'c2', field: 'newExerciseMuscles', from: null, to: 'quads, glutes' },
  ]
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
  const until = async (what: string, probe: () => Promise<boolean>) => {
    const end = Date.now() + 8000
    while (!(await probe())) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
      await sleep(15)
    }
  }

  /** The deletion's first two steps, by hand, with the Coach apply queued in between. Returns what each side did. */
  const run = async (to: string, finish: 'delete' | 'rollback') => {
    const conn = await pool.connect()
    try {
      await conn.query('BEGIN')
      await conn.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [U])
      const pid = (await conn.query(`SELECT pg_backend_pid() AS pid`)).rows[0].pid as number
      const changes = swap(to)
      const applying = handler.apply(db, U, { targetId, changes } as never, changes as never).then(r => r, e => e as Error)
      // The apply is queued behind the user row (with the fix, holding nothing but its own advisory lock).
      await until('the Coach apply queued behind the user row', async () =>
        (await pool.query(`SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, [pid])).rows.length > 0)
      let deletionError: unknown = null
      try {
        await conn.query(`SELECT id FROM programs WHERE user_id = $1 ORDER BY id FOR NO KEY UPDATE`, [U])
        if (finish === 'delete') await conn.query(`DELETE FROM users WHERE id = $1`, [U])
        await conn.query(finish === 'delete' ? 'COMMIT' : 'ROLLBACK')
      } catch (e) {
        deletionError = e
        await conn.query('ROLLBACK').catch(() => undefined)
      }
      return { deletionError, applied: await applying }
    } finally {
      conn.release()
    }
  }

  it('the deletion takes the programs without a deadlock, and the apply finds the account gone', async () => {
    await seed()
    const { deletionError, applied } = await run(NEW_A, 'delete')
    expect(code(deletionError), `deletion: ${String(deletionError)}`).toBeUndefined()
    expect(code(applied), `coach apply: ${String(applied)}`).not.toBe('40P01')
    expect(applied).toMatchObject({ ok: false, reason: 'not_found' })
    expect((await pool.query(`SELECT 1 FROM users WHERE id = $1`, [U])).rowCount).toBe(0)
    expect((await pool.query(`SELECT 1 FROM exercise_library WHERE name = $1`, [NEW_A])).rowCount).toBe(0)
  }, 30_000)

  it('when the other side lets go without deleting, the apply goes through and creates the exercise', async () => {
    await seed()
    const { deletionError, applied } = await run(NEW_B, 'rollback')
    expect(code(deletionError), `other side: ${String(deletionError)}`).toBeUndefined()
    expect(applied).toMatchObject({ ok: true })
    expect((await pool.query(`SELECT exercise_name FROM session_exercises WHERE id = $1`, [targetId])).rows[0].exercise_name).toBe(NEW_B)
    expect((await pool.query(`SELECT created_by FROM exercise_library WHERE name = $1`, [NEW_B])).rows[0].created_by).toBe(U)
  }, 30_000)
})
