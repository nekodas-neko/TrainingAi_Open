// #4435, the same shape outside the weekly check-in, against a real Postgres: a Coach lift-preference
// apply and its Undo hold the lift's rows and then name the user. A deletion holding the user row has to
// make them wait, not deadlock with them.
//
// Runs only against a real local dev Postgres — skips cleanly in CI without DATABASE_URL.
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-22'
const LIFT = 'Q4435 Fly'

describe.skipIf(!canRun)('#4435 — a Coach lift change that starts during an account deletion', () => {
  let pool: import('pg').Pool
  let db: Parameters<typeof import('@/lib/coach/apply').applyCoachPatch>[0]
  let apply: typeof import('@/lib/coach/apply')
  const users: string[] = []

  /** An account with one lift that already has a preference, so there is a row to hold. */
  async function account() {
    const userId = randomUUID()
    users.push(userId)
    await pool.query(`INSERT INTO users (id, email, timezone) VALUES ($1, $2, $3)`, [userId, `q4435c-${userId}@example.com`, TZ])
    const { rows: [program] } = await pool.query(
      `INSERT INTO programs (user_id, name, phase_mode, is_active, training_goal) VALUES ($1, 'Q4435', 'automatic', true, 'strength') RETURNING id`, [userId])
    const { rows: [session] } = await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Day', 0) RETURNING id`, [program.id])
    const { rows: [slot] } = await pool.query(
      `INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role) VALUES ($1, $2, 0, 'secondary') RETURNING id`, [session.id, LIFT])
    const change = (from: string | null, to: string) => apply.applyCoachPatch(db, userId,
      { domain: 'lift_preference', targetId: slot.id, changes: [{ id: 'c1', field: 'repRange', from, to }] } as never, ['c1'], TODAY, TZ)
    const first = await change(null, '12-15')
    if (!first.ok) throw new Error(`fixture: ${first.reason}`)
    return { userId, change, changeId: first.changeId }
  }

  /** Holds the user row as a deletion does, lets `write` run into it, then deletes. */
  async function duringDeletion(userId: string, write: () => Promise<{ ok: boolean; reason?: string }>) {
    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      await holder.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId])
      const answer = write().then(r => r.ok ? 'ok' : r.reason, (e: unknown) => `threw ${String(e)}`)
      await new Promise(r => setTimeout(r, 200))
      await holder.query('DELETE FROM users WHERE id = $1', [userId])
      await holder.query('COMMIT')
      return await answer
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined)
      holder.release()
    }
  }

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    apply = await import('@/lib/coach/apply')
  }, 60_000)
  afterAll(async () => {
    if (canRun) await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [users])
  })

  it('an apply waits and finds no account', async () => {
    const { userId, change } = await account()
    expect(await duringDeletion(userId, () => change('12-15', '8-10'))).toBe('not_found')
  })

  it('an Undo waits and finds no account', async () => {
    const { userId, changeId } = await account()
    expect(await duringDeletion(userId, () => apply.undoCoachChange(db, userId, changeId))).toBe('not_found')
  })
})
