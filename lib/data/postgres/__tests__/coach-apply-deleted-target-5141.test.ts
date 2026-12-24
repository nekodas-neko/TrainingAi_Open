/**
 * #5141: a Coach apply whose target was deleted since the card was drawn writes nothing, records no change
 * and answers `not_found`. "Mark recovered" wrote on a deleted injury; the other applies read the live row
 * but could write after a delete that landed between that read and their write.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-22'
const U = randomUUID()

describe.skipIf(!canRun)('Coach apply on a target deleted since (#5141)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let apply: typeof import('@/lib/coach/apply')
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    apply = await import('@/lib/coach/apply')
    repo = await (await import('@/lib/data')).getRepository()
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `q5141-${U}@example.com`, TZ])
  })

  const injury = async (extra = '') => (await pool.query(
    `INSERT INTO injuries (user_id, muscle_name, severity, started_date${extra ? ', resolved_date' : ''})
     VALUES ($1,'left shoulder','mild','2026-11-01'${extra ? `, '${extra}'` : ''}) RETURNING id`, [U])).rows[0].id as string
  const program = async (mode = 'manual') => {
    const id = (await pool.query(`INSERT INTO programs (user_id, name, phase_mode, is_active) VALUES ($1,'Q5141',$2,true) RETURNING id`, [U, mode])).rows[0].id as string
    const session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Day',0) RETURNING id`, [id])).rows[0].id as string
    const slot = (await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position) VALUES ($1,'Q5141 Fly',0) RETURNING id`, [session])).rows[0].id as string
    return { id, slot }
  }
  const run = (domain: string, targetId: string | null, changes: Record<string, unknown>[]) =>
    apply.applyCoachPatch(db, U, { domain, targetId, changes } as never, changes.map(c => c.id as string), TODAY, TZ)
  const recover = (id: string) => run('injury', id, [
    { id: 'm', field: 'muscleName', from: null, to: 'left shoulder' },
    { id: 'r', field: 'resolved', from: false, to: true },
  ])
  const row = async (table: string, id: string) => (await pool.query(`SELECT * FROM ${table} WHERE id = $1`, [id])).rows[0]
  const changeCount = async () => Number((await pool.query(`SELECT count(*) n FROM coach_changes WHERE user_id = $1`, [U])).rows[0].n)
  const NOT_FOUND = { ok: false, reason: 'not_found' }

  it.each([['active', ''], ['already recovered', '2026-11-02']])('Mark recovered on a deleted injury that was %s writes nothing', async (_n, resolved) => {
    const id = await injury(resolved)
    await repo.deleteInjury(id, U)
    const before = await row('injuries', id)
    expect(await recover(id)).toStrictEqual(NOT_FOUND)
    expect(await row('injuries', id)).toEqual(before)
    expect(await changeCount()).toBe(0)
  })

  it('Mark recovered on a live injury still recovers it', async () => {
    const id = await injury()
    expect(await recover(id)).toMatchObject({ ok: true })
    expect((await row('injuries', id)).resolved_date).not.toBeNull()
    expect(await changeCount()).toBe(1)
  })

  // The delete by hand holds the row, uncommitted, while the apply arrives: the apply reads it as live, waits
  // on its own write, and then has to see the delete.
  const racing = async (sql: string, params: unknown[], start: () => Promise<unknown>, table: string, id: string, expected: object = NOT_FOUND) => {
    const other = await pool.connect()
    try {
      await other.query('BEGIN')
      await other.query(sql, params)
      const deleted = (await other.query(`SELECT * FROM ${table} WHERE id = $1`, [id])).rows[0]
      const pid = (await other.query('SELECT pg_backend_pid() AS p')).rows[0].p
      const pending = start()
      for (let i = 0; ; i++) {
        const waiting = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, [pid])
        if (waiting.rows.length > 0) break
        if (i > 500) throw new Error('the apply never waited on the delete')
        await new Promise(r => setTimeout(r, 5))
      }
      await other.query('COMMIT')
      expect(await pending).toMatchObject(expected)
      expect(await row(table, id)).toEqual(deleted)
      expect(await changeCount()).toBe(0)
    } finally {
      await other.query('ROLLBACK').catch(() => {})
      other.release()
    }
  }
  const tombstone = (table: string) => `UPDATE ${table} SET deleted_at = now() WHERE id = $1`

  it('a recovery racing a delete by hand writes nothing', async () => {
    const id = await injury()
    await racing(tombstone('injuries'), [id], () => recover(id), 'injuries', id)
  })

  it('an injury update racing a delete by hand writes nothing', async () => {
    const id = await injury()
    await racing(tombstone('injuries'), [id], () => run('injury', null, [
      { id: 'm', field: 'muscleName', from: null, to: 'left shoulder' },
      { id: 's', field: 'severity', from: null, to: 'severe' },
    ]), 'injuries', id)
  })

  it.each([
    ['a removal', { id: 'x', field: 'removed', from: false, to: true }],
    ['a move', { id: 'x', field: 'position', from: 0, to: 0 }],
  ])('%s racing a removal of the slot by hand writes nothing', async (_n, change) => {
    const { slot } = await program()
    await racing(tombstone('session_exercises'), [slot], () => run('session_exercise', slot, [change]), 'session_exercises', slot)
  })

  it('an exercise change racing a delete of its program writes nothing into it', async () => {
    const { id, slot } = await program()
    const before = await row('session_exercises', slot)
    await racing(tombstone('programs'), [id], () => run('session_exercise', slot, [{ id: 'x', field: 'removed', from: false, to: true }]), 'programs', id)
    expect(await row('session_exercises', slot)).toEqual(before)
  })

  it('a phase change racing a delete of the program is not recorded', async () => {
    const { id } = await program()
    await racing(tombstone('programs'), [id], () => run('program_phase', id, [{ id: 'c', field: 'sessionsPerCycle', from: null, to: 4 }]), 'programs', id)
  })

  it('an early deload racing a delete of the program writes nothing', async () => {
    const { id } = await program('automatic')
    const workout = (await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1,'Day',$2) RETURNING id`, [U, `${TODAY}T12:00:00+10:00`])).rows[0].id as string
    const before = await row('workout_sessions', workout)
    await racing(tombstone('programs'), [id], () => run('early_deload', id, [{ id: 'd', field: 'deloadNow', from: false, to: true }]), 'programs', id)
    expect(await row('workout_sessions', workout)).toEqual(before)
  })

  // Review of #5153: an edit that lands between the apply's read and its row lock is refused, not overwritten.
  it.each([
    ['program_phase', `sessions_per_cycle = 5`, [{ id: 'c', field: 'sessionsPerCycle', from: null, to: 4 }]],
    ['early_deload', `early_deload_week_start = '2026-11-16'`, [{ id: 'd', field: 'deloadNow', from: false, to: true }]],
  ] as const)('a %s apply behind an edit of the same value is refused as out of date', async (domain, set, changes) => {
    const { id } = await program('automatic')
    await racing(`UPDATE programs SET ${set} WHERE id = $1`, [id], () => run(domain, id, [...changes]), 'programs', id, { ok: false, reason: 'stale' })
  })
})
