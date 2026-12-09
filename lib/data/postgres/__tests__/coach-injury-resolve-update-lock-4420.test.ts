/**
 * #4420 item 3: a Coach resolve and a Coach update of the same injury were not serialised. The update
 * (and the create) hold a per-user, per-area lock; the resolve held only its own per-injury lock, so the
 * two interleaved. The resolve now takes the area lock too, after its own, so both land in one order and
 * their history rows match what was written.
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

describe.skipIf(!canRun)('a resolve and an update of one injury are serialised (#4420)', () => {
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
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `q4420-lock-${U}@example.com`, TZ])
    injury = (await pool.query(
      `INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'Left shoulder','mild','2026-11-01') RETURNING id`, [U])).rows[0].id
  })

  const resolve = () => {
    const p = { domain: 'injury' as const, targetId: injury, changes: [
      { id: 'm', field: 'muscleName', from: null, to: 'Left shoulder' }, { id: 'r', field: 'resolved', from: false, to: true },
    ] }
    return apply.applyCoachPatch(db, U, p as never, ['m', 'r'], TODAY, TZ)
  }
  const update = () => {
    const p = { domain: 'injury' as const, targetId: null, changes: [
      { id: 'm', field: 'muscleName', from: null, to: 'left  shoulder' }, { id: 's', field: 'severity', from: null, to: 'severe' },
    ] }
    return apply.applyCoachPatch(db, U, p as never, ['m', 's'], TODAY, TZ)
  }

  it('a resolve waits behind the lock a create or update of that area holds', async () => {
    const { lockWait } = await import('@/lib/coach/lock-wait')
    const was = lockWait.ms
    lockWait.ms = 200
    const other = await pool.connect()
    try {
      await other.query('BEGIN')
      await other.query(`SELECT pg_advisory_xact_lock(hashtext('injuries:muscle'), hashtext($1))`, [`${U}:left shoulder`])
      const res = await resolve()
      expect(res).toMatchObject({ ok: false, reason: 'busy' })
      expect((await pool.query(`SELECT resolved_date FROM injuries WHERE id = $1`, [injury])).rows[0].resolved_date).toBeNull()
      expect((await pool.query(`SELECT 1 FROM coach_changes WHERE user_id = $1`, [U])).rows).toHaveLength(0)
    } finally {
      await other.query('ROLLBACK').catch(() => {})
      other.release()
      lockWait.ms = was
    }
  })

  it(`a resolve and an update fired together ${ROUNDS} times land in one order, with history that matches the rows`, async () => {
    for (let i = 0; i < ROUNDS; i++) {
      await pool.query(`DELETE FROM coach_changes WHERE user_id = $1`, [U])
      await pool.query(`DELETE FROM injuries WHERE user_id = $1 AND id <> $2`, [U, injury])
      await pool.query(`UPDATE injuries SET severity = 'mild', resolved_date = NULL, updated_at = now() WHERE id = $1`, [injury])
      const [a, b] = await Promise.all(i % 2 ? [resolve(), update()] : [update(), resolve()])
      const [res, upd] = i % 2 ? [a, b] : [b, a]
      expect(res, `round ${i}: resolve`).toMatchObject({ ok: true })
      expect(upd, `round ${i}: update`).toMatchObject({ ok: true })

      const history = (await pool.query(
        `SELECT domain, target_id, before_state FROM coach_changes WHERE user_id = $1 ORDER BY applied_at, id`, [U])).rows
      expect(history, `round ${i}: two history rows`).toHaveLength(2)
      const original = (await pool.query(`SELECT severity, resolved_date FROM injuries WHERE id = $1`, [injury])).rows[0]
      const all = (await pool.query(`SELECT id FROM injuries WHERE user_id = $1`, [U])).rows
      const updateRow = history.find(h => 'existed' in h.before_state)!
      const resolveRow = history.find(h => 'resolvedDate' in h.before_state)!
      expect(original.resolved_date, `round ${i}: the injury is resolved`).not.toBeNull()
      if (history[0] === updateRow) {
        // Update first, then resolve: one row, updated and then recovered.
        expect(all, `round ${i}`).toHaveLength(1)
        expect(updateRow.before_state).toMatchObject({ existed: true, severity: 'mild' })
        expect(original.severity).toBe('severe')
      } else {
        // Resolve first: the update finds no active injury and logs a new one; the recovered row is untouched.
        expect(all, `round ${i}`).toHaveLength(2)
        expect(updateRow.before_state).toMatchObject({ existed: false })
        expect(original.severity).toBe('mild')
        expect(updateRow.target_id).not.toBe(injury)
      }
      expect(resolveRow.target_id).toBe(injury)
    }
  }, 60_000)
})
