/**
 * #4425 item 1: an update of an injury and the Undo of the update before it were not serialised. The update
 * holds the per-user, per-area lock; the Undo held only the injury's own lock, so the Undo could check "is the
 * row still what change A set?", the update could then write change B, and the Undo restored the value from
 * before A over it: both answered ok, the row held A's old value, and History still said B was in effect.
 * The Undo now takes the area lock too, after its own lock and before the check.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-22'
const U = randomUUID()
const ROUNDS = 40

describe.skipIf(!canRun)('an update and the Undo of the update before it are serialised (#4425)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let apply: typeof import('@/lib/coach/apply')
  let injury: string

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
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `q4425-undo-${U}@example.com`, TZ])
    injury = (await pool.query(
      `INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'Left shoulder','mild','2026-11-01') RETURNING id`, [U])).rows[0].id
  })

  const update = (severity: string) => {
    const p = { domain: 'injury' as const, targetId: null, changes: [
      { id: 'm', field: 'muscleName', from: null, to: 'left shoulder' }, { id: 's', field: 'severity', from: null, to: severity },
    ] }
    return apply.applyCoachPatch(db, U, p as never, ['m', 's'], TODAY, TZ)
  }
  const severity = async () => (await pool.query(`SELECT severity FROM injuries WHERE id = $1`, [injury])).rows[0].severity as string
  const liveHistory = async () => (await pool.query(
    `SELECT id, before_state FROM coach_changes WHERE user_id = $1 AND undone_at IS NULL ORDER BY applied_at DESC, id DESC`, [U])).rows

  it('a Undo waits behind the lock an update of that area holds', async () => {
    const a = await update('moderate') as { changeId: string }
    const { lockWait } = await import('@/lib/coach/lock-wait')
    const was = lockWait.ms
    lockWait.ms = 200
    const other = await pool.connect()
    try {
      await other.query('BEGIN')
      await other.query(`SELECT pg_advisory_xact_lock(hashtext('injuries:muscle'), hashtext($1))`, [`${U}:left shoulder`])
      expect(await apply.undoCoachChange(db, U, a.changeId)).toMatchObject({ ok: false, reason: 'busy' })
      expect(await severity()).toBe('moderate')
      expect((await liveHistory())).toHaveLength(1)
    } finally {
      await other.query('ROLLBACK').catch(() => {})
      other.release()
      lockWait.ms = was
    }
  })

  it('an Undo of a create (a soft delete) and of a resolve wait behind it too', async () => {
    const { lockWait } = await import('@/lib/coach/lock-wait')
    const created = await (async () => {
      await pool.query(`DELETE FROM injuries WHERE id = $1`, [injury])
      const p = { domain: 'injury' as const, targetId: null, changes: [{ id: 'm', field: 'muscleName', from: null, to: 'right knee' }] }
      return apply.applyCoachPatch(db, U, p as never, ['m'], TODAY, TZ) as Promise<{ changeId: string; ok: true }>
    })()
    const [{ id: knee }] = (await pool.query(`SELECT id FROM injuries WHERE user_id = $1`, [U])).rows
    const resolved = await apply.applyCoachPatch(db, U, { domain: 'injury', targetId: knee, changes: [
      { id: 'm', field: 'muscleName', from: null, to: 'right knee' }, { id: 'r', field: 'resolved', from: false, to: true },
    ] } as never, ['m', 'r'], TODAY, TZ) as { changeId: string }
    const was = lockWait.ms
    lockWait.ms = 200
    const other = await pool.connect()
    try {
      await other.query('BEGIN')
      await other.query(`SELECT pg_advisory_xact_lock(hashtext('injuries:muscle'), hashtext($1))`, [`${U}:right knee`])
      expect(await apply.undoCoachChange(db, U, resolved.changeId)).toMatchObject({ ok: false, reason: 'busy' })
      await other.query('ROLLBACK')
      expect(await apply.undoCoachChange(db, U, resolved.changeId)).toMatchObject({ ok: true })
      await other.query('BEGIN')
      await other.query(`SELECT pg_advisory_xact_lock(hashtext('injuries:muscle'), hashtext($1))`, [`${U}:right knee`])
      expect(await apply.undoCoachChange(db, U, created.changeId)).toMatchObject({ ok: false, reason: 'busy' })
      expect((await pool.query(`SELECT deleted_at FROM injuries WHERE id = $1`, [knee])).rows[0].deleted_at).toBeNull()
    } finally {
      await other.query('ROLLBACK').catch(() => {})
      other.release()
      lockWait.ms = was
    }
  })

  it(`an update and the Undo of the update before it, fired together ${ROUNDS} times, land in one order and agree with History`, async () => {
    let undoWon = 0, updateWon = 0
    for (let i = 0; i < ROUNDS; i++) {
      await pool.query(`DELETE FROM coach_changes WHERE user_id = $1`, [U])
      await pool.query(`UPDATE injuries SET severity = 'mild', updated_at = now() WHERE id = $1`, [injury])
      const a = await update('moderate') as { ok: true; changeId: string }
      expect(a, `round ${i}: change A`).toMatchObject({ ok: true })
      // Alternate which request is sent first.
      const fireUpdate = () => update('severe')
      const fireUndo = () => apply.undoCoachChange(db, U, a.changeId)
      let b: Awaited<ReturnType<typeof update>>, undone: Awaited<ReturnType<typeof fireUndo>>
      if (i % 2) { [b, undone] = await Promise.all([fireUpdate(), fireUndo()]) }
      else { [undone, b] = await Promise.all([fireUndo(), fireUpdate()]) }
      expect(b, `round ${i}: change B`).toMatchObject({ ok: true })
      const history = await liveHistory()
      if (undone.ok) {
        // Undo first: A is out, B was written over A's undone value, so B's "before" is the seeded one.
        undoWon++
        expect(history, `round ${i}: only B is live`).toHaveLength(1)
        expect(history[0].before_state, `round ${i}`).toMatchObject({ severity: 'mild' })
      } else {
        // Update first: A is no longer the change in effect, and stays live under B.
        updateWon++
        expect(undone, `round ${i}: the Undo`).toMatchObject({ ok: false, reason: 'stale' })
        expect(history, `round ${i}: A and B are live`).toHaveLength(2)
        expect(history[0].before_state, `round ${i}`).toMatchObject({ severity: 'moderate' })
      }
      expect(await severity(), `round ${i}: the row is B's value`).toBe('severe')
      // Every change still undoable in turn, newest first, back to the seeded row.
      for (const h of history) {
        expect(await apply.undoCoachChange(db, U, h.id), `round ${i}: unwinding`).toMatchObject({ ok: true })
      }
      expect(await severity(), `round ${i}: back to the seeded row`).toBe('mild')
    }
    expect(undoWon + updateWon).toBe(ROUNDS)
  }, 120_000)
})
