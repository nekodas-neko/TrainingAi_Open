/**
 * #4425 item 4: the preview found the stored injury through the SQL key of the proposed area, then compared
 * the area by a JavaScript lower-cased key. Postgres and JavaScript fold a dotted capital I differently, so the
 * phone's lost-answer check read an area it had just found as "not holding". The preview now takes the area
 * the row was found by as the same area.
 *
 * Runs only against a real Postgres (DATABASE_URL). Skips the assertion on a database whose `lower()` agrees
 * with JavaScript's. Made-up names only; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const U = randomUUID()
const DOTTED = 'İstanbul', PLAIN = 'istanbul'

describe.skipIf(!canRun)('the preview reads an area it found by its SQL key as holding (#4425)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let handler: ReturnType<typeof import('@/lib/coach/domains/injury').injuryHandler>
  let sqlFolds = false

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    handler = (await import('@/lib/coach/domains/injury')).injuryHandler('2026-11-22')
    const k = async (a: string) => (await pool.query(`SELECT lower($1::text) AS k`, [a])).rows[0].k as string
    // Postgres calls the two spellings one area; JavaScript does not.
    sqlFolds = await k(DOTTED) === await k(PLAIN) && DOTTED.toLowerCase() !== PLAIN.toLowerCase()
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `q4425-key-${U}@example.com`, TZ])
  })

  const preview = (proposed: string) => handler.preview(db, U, {
    domain: 'injury', targetId: null,
    changes: [
      { id: 'm', field: 'muscleName', from: proposed, to: proposed },
      { id: 's', field: 'severity', from: 'mild', to: 'severe' },
    ],
  } as never)

  it.each([[DOTTED, PLAIN], [PLAIN, DOTTED]])('a stored %j, proposed as %j, is the same area and not out of date', async (stored, proposed) => {
    if (!sqlFolds) return
    await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,$2,'mild','2026-11-01')`, [U, stored])
    const res = await preview(proposed)
    expect(res.target?.id).not.toBeNull()
    expect(res.drift).toEqual([])
  })

  it('a genuinely different stored severity is still reported', async () => {
    if (!sqlFolds) return
    await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,$2,'moderate','2026-11-01')`, [U, DOTTED])
    const res = await preview(PLAIN)
    expect(res.drift.map(d => d.field)).toEqual(['severity'])
  })
})
