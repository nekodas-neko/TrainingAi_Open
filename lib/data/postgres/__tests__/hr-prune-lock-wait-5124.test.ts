/**
 * #5124 follow-up: the heart-rate prune waited for an account row with no bound, so behind a long account
 * deletion it sat until the statement timeout. It gives up after `lockWait` like every other writer.
 *
 * Real Postgres only (DATABASE_URL). Made-up account and readings. Everything runs in one rolled-back
 * transaction, so nothing another test file stored is pruned.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { sql } from 'drizzle-orm'
import { lockWait } from '@/lib/coach/lock-wait'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()

describe.skipIf(!canRun)('the heart-rate prune’s account lock is bounded', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  const usual = lockWait.ms

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    await pool.query(`INSERT INTO users (id, email, password_hash) VALUES ($1,$2,'x')`, [U, `q5124-prune-${U}@example.com`])
    const w = (await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1,'Old','1990-01-01T10:00:00Z','1990-01-01T11:00:00Z') RETURNING id`, [U])).rows[0].id
    await pool.query(`INSERT INTO workout_hr_stats (workout_session_id, user_id) VALUES ($1,$2)`, [w, U])
    await pool.query(`INSERT INTO oura_heartrate (user_id, timestamp, bpm, source) VALUES ($1,'1990-01-01T10:05:00Z',90,'ble')`, [U])
    lockWait.ms = 200
  })
  afterAll(async () => {
    lockWait.ms = usual
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
  })

  it('gives up with a lock timeout while a deletion holds the account row', async () => {
    const { freezeWorkoutHrDensity } = await import('@/lib/data/postgres/slices/oura')
    const deletion = await pool.connect()
    try {
      await deletion.query('BEGIN')
      await deletion.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [U])
      const code = await db.transaction(async tx => {
        // A wait that is not bounded by `lockWait` ends here instead, as 57014.
        await tx.execute(sql`SET LOCAL statement_timeout = '3s'`)
        await freezeWorkoutHrDensity(tx as never, sql`'1991-01-01'::timestamptz`)
        tx.rollback()
      }).then(() => 'ok', (e: { cause?: { code?: string }; code?: string }) => e.cause?.code ?? e.code)
      expect(code).toBe('55P03')
    } finally {
      await deletion.query('ROLLBACK')
      deletion.release()
    }
  })
})
