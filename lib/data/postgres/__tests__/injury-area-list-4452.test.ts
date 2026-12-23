/**
 * #4452. The Coach and the check-in name an injury's area from the list the filters understand, and the
 * confirm card counts by the filter itself. Runs only against a real Postgres (DATABASE_URL). Made-up names.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()
const PRESS = 'Q4452 Press'
const CURL = 'Q4452 Curl'

describe.skipIf(!canRun)('the confirm card counts what the filter would remove (#4452)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    await pool.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [U, `q4452-${U}@example.invalid`])
    await pool.query(
      `INSERT INTO exercise_library (name, muscles) VALUES
         ($1, '[{"muscle":"chest","role":"main"},{"muscle":"shoulders","role":"secondary"}]'::jsonb),
         ($2, '[{"muscle":"biceps","role":"main"}]'::jsonb)
       ON CONFLICT (name) DO UPDATE SET muscles = EXCLUDED.muscles`, [PRESS, CURL])
    const [{ id: program }] = (await pool.query(`INSERT INTO programs (user_id, name, is_active) VALUES ($1, 'Q4452', true) RETURNING id`, [U])).rows
    const [{ id: session }] = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Push', 0) RETURNING id`, [program])).rows
    // The row's own muscle list says nothing of the shoulders: the filter reads the library, so the card must too.
    for (const [i, name] of [PRESS, CURL].entries()) {
      await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, muscle_groups, position) VALUES ($1, $2, ARRAY['chest'], $3)`, [session, name, i])
    }
  })

  afterAll(async () => {
    if (!pool) return
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`DELETE FROM exercise_library WHERE name = ANY($1)`, [[PRESS, CURL]])
  })

  const warning = async (area: string) => {
    const { injuryHandler } = await import('@/lib/coach/domains/injury')
    const preview = await injuryHandler('2026-12-01').preview(db, U, {
      domain: 'injury', targetId: null, changes: [{ id: 'c1', field: 'muscleName', from: null, to: area }],
    })
    return preview.consequences.find(c => c.text.includes('in your program train'))?.text ?? null
  }

  it('does not add a second injury when a proposal would move a logged one to another area', async () => {
    const { injuryHandler } = await import('@/lib/coach/domains/injury')
    await pool.query(`INSERT INTO injuries (user_id, muscle_name, severity, started_date) VALUES ($1,'Left shoulder','mild','2026-11-20')`, [U])
    const changes = [{ id: 'c1', field: 'muscleName' as const, from: 'Left shoulder', to: 'shoulders' }]
    const preview = await injuryHandler('2026-12-01').preview(db, U, { domain: 'injury', targetId: null, changes })
    expect(preview.consequences.map(c => c.text).join(' ')).toContain('This cannot be applied')
    const result = await injuryHandler('2026-12-01').apply(db, U, { domain: 'injury', targetId: null, changes }, changes)
    expect(result).toMatchObject({ ok: false, reason: 'invalid' })
    expect((await pool.query(`SELECT 1 FROM injuries WHERE user_id = $1`, [U])).rowCount).toBe(1)
  })

  it('counts an exercise that uses the area in any role', async () => {
    expect(await warning('shoulders')).toBe(`1 exercise in your program trains this: ${PRESS}`)
  })

  it('counts nothing for an area the filter would not match, rather than promising it', async () => {
    for (const area of ['Left shoulder', 'shoulder', 'rotator cuff']) expect(await warning(area), area).toBeNull()
  })
})
