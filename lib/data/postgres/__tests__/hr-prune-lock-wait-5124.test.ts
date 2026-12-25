/**
 * #5124 follow-up: the heart-rate prune waited for an account row with no bound, so behind a long account
 * deletion it sat until the statement timeout. It gives up after `lockWait` like every other writer.
 *
 * Real Postgres only (DATABASE_URL). Made-up account and readings. Everything runs in one rolled-back
 * transaction, so nothing another test file stored is pruned.
 *
 * #5212: the readings are two days old, inside `HR_RETENTION_DAYS`. Any file that stores heart rate
 * starts the real prune on the same database, which froze and deleted this file's older readings and
 * left the freeze under test with nothing to lock.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { sql } from 'drizzle-orm'
import { lockWait } from '@/lib/coach/lock-wait'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()
// Newer than anything the real prune touches; the freeze under test is given a cutoff after them.
const STARTED = new Date(Date.now() - 2 * 86_400_000)
const after = (minutes: number) => new Date(STARTED.getTime() + minutes * 60_000)
const CUTOFF = after(24 * 60)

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
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1,'Made-up',$2,$3) RETURNING id`, [U, STARTED, after(60)])).rows[0].id
    await pool.query(`INSERT INTO workout_hr_stats (workout_session_id, user_id) VALUES ($1,$2)`, [w, U])
    await pool.query(`INSERT INTO oura_heartrate (user_id, timestamp, bpm, source) VALUES ($1,$2,90,'ble')`, [U, after(5)])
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
        await freezeWorkoutHrDensity(tx as never, sql`${CUTOFF.toISOString()}::timestamptz`)
        tx.rollback()
      }).then(() => 'ok', (e: { cause?: { code?: string }; code?: string }) => e.cause?.code ?? e.code)
      expect(code).toBe('55P03')
    } finally {
      await deletion.query('ROLLBACK')
      deletion.release()
    }
  })
})
