import { describe, it, expect, afterAll } from 'vitest'
import { getPool } from '@/lib/data/postgres/client'
import { rateLimit, refundRateLimit, _awaitRateLimitFlushes, _resetRateLimitL1 } from '../rate-limit'

// Review of #4192: the unit tests mock the database, so the SQL clamp `GREATEST(count + $2, 0)` was never
// run. This one runs the real upsert, and is skipped where no database is configured.
const canRun = !!process.env.DATABASE_URL
const KEY = 'clamp-test:4194'

describe.skipIf(!canRun)('rate_limits upsert clamp (real Postgres)', () => {
  afterAll(async () => {
    if (canRun) await getPool().query('DELETE FROM rate_limits WHERE key = $1', [KEY])
  })

  it('a refund can never drive the stored count below zero', async () => {
    _resetRateLimitL1()
    const pool = getPool()
    await pool.query('DELETE FROM rate_limits WHERE key = $1', [KEY])

    expect(rateLimit(KEY, 5, 60_000)).toBe(true)
    await _awaitRateLimitFlushes()
    expect((await pool.query('SELECT count FROM rate_limits WHERE key = $1', [KEY])).rows[0].count).toBe(1)

    // The stored count is already spent elsewhere (another replica's refund); this replica still holds 1.
    await pool.query('UPDATE rate_limits SET count = 0 WHERE key = $1', [KEY])
    refundRateLimit(KEY, 60_000)
    await _awaitRateLimitFlushes()
    expect((await pool.query('SELECT count FROM rate_limits WHERE key = $1', [KEY])).rows[0].count).toBe(0)
  })
})
