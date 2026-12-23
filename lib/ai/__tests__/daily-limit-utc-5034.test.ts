// #5034 — the daily limit's local day comes from a zone the account sets, so a second count runs on
// the UTC date. Against a real Postgres (skipped without DATABASE_URL); no model is involved.
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'

vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => ({ insertErrorEvent: async () => {} }) }))

const USER = '50340000-0000-4000-8000-000000000001'
const canRun = !!process.env.DATABASE_URL

describe.skipIf(!canRun)('the daily limit on model calls has a bound on the UTC day (#5034)', () => {
  let pool: import('pg').Pool
  const limiter = () => import('../daily-limit')
  const utcKey = () => `ai-utc:${USER}:${todayInTz('UTC')}`
  const dayKey = (tz: string) => `ai-day:${USER}:${todayInTz(tz)}`
  const stored = async (key: string) => Number((await pool.query('SELECT count FROM rate_limits WHERE key = $1', [key])).rows[0]?.count ?? 0)
  const setCount = (key: string, n: number) => pool.query(
    `INSERT INTO rate_limits (key, count, window_start) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET count = $2`, [key, n])
  const zone = (tz: string) => pool.query('UPDATE users SET timezone = $2 WHERE id = $1', [USER, tz])
  const clean = () => pool.query('DELETE FROM rate_limits WHERE key LIKE $1', [`%${USER}%`])
  // Two zones 24 hours or more apart: never the same local date.
  const EAST = 'Pacific/Kiritimati'
  const WEST = 'Pacific/Pago_Pago'

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    pool = client.getPool()
    await client.ensureSchema()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, 'limit-5034@example.com', 'x', $2)
       ON CONFLICT (id) DO NOTHING`, [USER, EAST])
  }, 60_000)
  beforeEach(async () => {
    await clean()
    await zone(EAST)
    ;(await limiter()).resetAiDailyLimitForTests()
  })
  afterEach(() => { vi.restoreAllMocks() })
  afterAll(async () => {
    await clean()
    await pool.query('DELETE FROM users WHERE id = $1', [USER])
  })

  it('counts each request on both, and gives a returned one back on both', async () => {
    const { reserveAiCall, releaseAiCall } = await limiter()
    const first = await reserveAiCall(USER)
    await reserveAiCall(USER)
    expect([await stored(dayKey(EAST)), await stored(utcKey())]).toEqual([2, 2])
    await releaseAiCall(first)
    expect([await stored(dayKey(EAST)), await stored(utcKey())]).toEqual([1, 1])
  })

  it('refuses at the UTC ceiling on a fresh local day, and counts nothing for the refusal', async () => {
    const { reserveAiCall, AI_UTC_DAY_CALL_LIMIT } = await limiter()
    await setCount(utcKey(), AI_UTC_DAY_CALL_LIMIT - 1)
    await reserveAiCall(USER)
    await zone(WEST)
    await expect(reserveAiCall(USER)).rejects.toMatchObject({ name: 'AiDailyLimitError' })
    expect(await stored(utcKey())).toBe(AI_UTC_DAY_CALL_LIMIT)
    expect(await stored(dayKey(WEST))).toBe(0)
  })

  it('two full local days fit inside one UTC day: someone who keeps their zone meets the daily limit first', async () => {
    const { AI_DAILY_CALL_LIMIT, AI_UTC_DAY_CALL_LIMIT, reserveAiCall } = await limiter()
    expect(AI_UTC_DAY_CALL_LIMIT).toBe(2 * AI_DAILY_CALL_LIMIT)
    await setCount(utcKey(), AI_DAILY_CALL_LIMIT) // yesterday's local day, all of it inside this UTC day
    await setCount(dayKey(EAST), AI_DAILY_CALL_LIMIT - 1)
    await reserveAiCall(USER)
    await expect(reserveAiCall(USER)).rejects.toMatchObject({ name: 'AiDailyLimitError' })
    expect(await stored(dayKey(EAST))).toBe(AI_DAILY_CALL_LIMIT)
    expect(await stored(utcKey())).toBe(AI_DAILY_CALL_LIMIT + 1)
  })

  it('does not count a request on the UTC day when the local day refuses it', async () => {
    const { reserveAiCall, AI_DAILY_CALL_LIMIT } = await limiter()
    await setCount(dayKey(EAST), AI_DAILY_CALL_LIMIT)
    await expect(reserveAiCall(USER)).rejects.toMatchObject({ name: 'AiDailyLimitError' })
    expect(await stored(utcKey())).toBe(0)
  })

  it('never passes the UTC ceiling when calls arrive together', async () => {
    const { reserveAiCall, AI_UTC_DAY_CALL_LIMIT } = await limiter()
    await setCount(utcKey(), AI_UTC_DAY_CALL_LIMIT - 3)
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => reserveAiCall(USER)))
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(3)
    expect(await stored(utcKey())).toBe(AI_UTC_DAY_CALL_LIMIT)
  })

  it('takes and returns many at once without the two locking each other out', async () => {
    const { reserveAiCall, releaseAiCall } = await limiter()
    // The UTC row stored before the local one: the order a single UPDATE of the pair would lock in.
    await setCount(utcKey(), 0)
    await setCount(dayKey(EAST), 0)
    const failed: unknown[] = []
    const query = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>
    vi.spyOn(pool, 'query').mockImplementation(((...args: unknown[]) => {
      const answer = query(...args)
      answer.catch(err => { failed.push((err as { code?: string }).code) })
      return answer
    }) as never)
    await Promise.all(Array.from({ length: 8 }, async (_, worker) => {
      for (let i = 0; i < 20; i++) {
        const taken = await reserveAiCall(USER)
        if ((i + worker) % 2) await releaseAiCall(taken)
      }
    }))
    expect(failed).toEqual([])
    expect([await stored(dayKey(EAST)), await stored(utcKey())]).toEqual([80, 80])
  }, 60_000)
})
