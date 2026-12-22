/**
 * #4425 item 2: an Undo of an injury change whose row is gone (the account or the row deleted between
 * the Undo reading its record and writing the row) threw `injury undo wrote no row` and answered 500.
 * A missing row is not found.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-22'
const U = randomUUID()

describe.skipIf(!canRun)('an Undo of an injury change whose row is gone is not found (#4425)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let apply: typeof import('@/lib/coach/apply')

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    apply = await import('@/lib/coach/apply')
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `q4425-gone-${U}@example.com`, TZ])
  })

  const run = (severity?: string) => {
    const changes = [{ id: 'm', field: 'muscleName', from: null, to: 'left shoulder' },
      ...(severity ? [{ id: 's', field: 'severity', from: null, to: severity }] : [])]
    return apply.applyCoachPatch(db, U, { domain: 'injury', targetId: null, changes } as never, changes.map(c => c.id), TODAY, TZ) as Promise<{ ok: true; changeId: string }>
  }

  it('the Undo of a create answers not found when the row has been deleted', async () => {
    const created = await run()
    await pool.query(`DELETE FROM injuries WHERE user_id = $1`, [U])
    expect(await apply.undoCoachChange(db, U, created.changeId)).toEqual({ ok: false, reason: 'not_found' })
  })

  it('the Undo of an update answers not found when the row has been deleted', async () => {
    await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'left shoulder','mild','2026-11-01')`, [U])
    const updated = await run('severe')
    await pool.query(`DELETE FROM injuries WHERE user_id = $1`, [U])
    expect(await apply.undoCoachChange(db, U, updated.changeId)).toEqual({ ok: false, reason: 'not_found' })
    // Nothing of the Undo was recorded: the change is still in History as applied.
    expect((await pool.query(`SELECT undone_at FROM coach_changes WHERE id = $1`, [updated.changeId])).rows[0].undone_at).toBeNull()
  })

  // #4425 item 3, here for the fixtures: the Coach apply refuses an area that is empty after normalising.
  it('the Coach apply refuses an area that is only whitespace, and writes nothing', async () => {
    for (const area of ['   ', '\u00a0\t ']) {
      const changes = [{ id: 'm', field: 'muscleName', from: null, to: area }]
      const res = await apply.applyCoachPatch(db, U, { domain: 'injury', targetId: null, changes } as never, ['m'], TODAY, TZ)
      expect(res).toMatchObject({ ok: false, reason: 'invalid' })
    }
    expect((await pool.query(`SELECT 1 FROM injuries WHERE user_id = $1`, [U])).rows).toHaveLength(0)
    expect((await pool.query(`SELECT 1 FROM coach_changes WHERE user_id = $1`, [U])).rows).toHaveLength(0)
  })
})
