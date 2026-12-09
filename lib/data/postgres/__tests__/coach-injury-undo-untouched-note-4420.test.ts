/**
 * #4420 item 1: Undo of an injury update put back every field the change could carry, so a note the
 * person edited after a severity change went back to what it was before the Coach's change. Undo now
 * restores only the fields the change wrote.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-22'
const U = randomUUID()

describe.skipIf(!canRun)('undo of an injury update restores only what the change wrote (#4420)', () => {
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
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `q4420-undo-${U}@example.com`, TZ])
  })

  const patch = (changes: { id: string; field: string; from: unknown; to: unknown }[]) => ({
    domain: 'injury' as const, targetId: null,
    changes: [{ id: 'm', field: 'muscleName', from: null, to: 'left shoulder' }, ...changes],
  })
  const run = (p: ReturnType<typeof patch>) => apply.applyCoachPatch(db, U, p as never, p.changes.map(c => c.id), TODAY, TZ)
  const row = async () => (await pool.query(`SELECT id, severity, notes FROM injuries WHERE user_id = $1 AND deleted_at IS NULL`, [U])).rows
  const seed = async (severity: string, notes: string | null) => {
    await pool.query(
      `INSERT INTO injuries (user_id, muscle_name, severity, notes, started_date) VALUES ($1,'left shoulder',$2,$3,'2026-11-01')`,
      [U, severity, notes])
  }

  it('a note edited after a severity change survives that change\'s undo', async () => {
    await seed('mild', 'Pinches overhead')
    const res = await run(patch([{ id: 's', field: 'severity', from: null, to: 'severe' }]))
    expect(res).toMatchObject({ ok: true })
    await pool.query(`UPDATE injuries SET notes = 'Edited by me later' WHERE user_id = $1`, [U])
    const undone = await apply.undoCoachChange(db, U, (res as { changeId: string }).changeId)
    expect(undone).toMatchObject({ ok: true })
    expect(await row()).toMatchObject([{ severity: 'mild', notes: 'Edited by me later' }])
  })

  it('a severity edited after a note change survives that change\'s undo', async () => {
    await seed('mild', 'Pinches overhead')
    const res = await run(patch([{ id: 'n', field: 'notes', from: null, to: 'Worse at night' }]))
    expect(res).toMatchObject({ ok: true })
    await pool.query(`UPDATE injuries SET severity = 'severe' WHERE user_id = $1`, [U])
    expect(await apply.undoCoachChange(db, U, (res as { changeId: string }).changeId)).toMatchObject({ ok: true })
    expect(await row()).toMatchObject([{ severity: 'severe', notes: 'Pinches overhead' }])
  })

  it('a change that wrote both fields still restores both', async () => {
    await seed('mild', 'Pinches overhead')
    const res = await run(patch([
      { id: 's', field: 'severity', from: null, to: 'severe' }, { id: 'n', field: 'notes', from: null, to: 'Worse at night' },
    ]))
    expect(await apply.undoCoachChange(db, U, (res as { changeId: string }).changeId)).toMatchObject({ ok: true })
    expect(await row()).toMatchObject([{ severity: 'mild', notes: 'Pinches overhead' }])
  })

  it('a history row written before this change (both fields recorded) still restores both', async () => {
    await seed('mild', 'Pinches overhead')
    const res = await run(patch([{ id: 's', field: 'severity', from: null, to: 'severe' }]))
    await pool.query(
      `UPDATE coach_changes SET before_state = jsonb_build_object('severity','mild','notes','Pinches overhead','existed',true) WHERE id = $1`,
      [(res as { changeId: string }).changeId])
    expect(await apply.undoCoachChange(db, U, (res as { changeId: string }).changeId)).toMatchObject({ ok: true })
    expect(await row()).toMatchObject([{ severity: 'mild', notes: 'Pinches overhead' }])
  })
})
