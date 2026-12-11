// #4548 — the admin backfill (a storing audit) fails a day only on a lost read the live payload also
// stops a write for (`STORED_ROW_READS`); a read that feeds only served figures (movement here) is named
// and the day stores what it always did. Real Postgres (skips without DATABASE_URL), made-up account,
// no model call, the clock faked at one fixed local midday.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const USER = '00000000-0000-4000-8000-000000454831'
const TZ = 'Australia/Brisbane'
const PINNED_DAY = '2026-11-18'
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000454831', timezone: 'Australia/Brisbane', isAdmin: true } })) }))

const canRun = !!process.env.DATABASE_URL

describe.skipIf(!canRun)('the admin backfill and a lost read (#4548)', () => {
  let pool: import('pg').Pool
  const today = PINNED_DAY
  const yesterday = shiftDateStr(today, -1)

  const run = async () => {
    const { _resetRateLimitL1, _awaitRateLimitFlushes } = await import('@/lib/rate-limit')
    await _awaitRateLimitFlushes(); _resetRateLimitL1()
    const { POST } = await import('../route')
    const { NextRequest } = await import('next/server')
    const res = await POST(new NextRequest(`http://localhost/api/admin/backfill-derived-scores?from=${yesterday}&to=${today}&dryRun=false`, { method: 'POST' }))
    expect(res.status).toBe(200)
    return (await res.json()) as { days: { date: string; error?: string }[] }
  }
  const rows = async () => (await pool.query(
    `SELECT to_jsonb(d) - 'id' - 'user_id' - 'created_at' - 'updated_at' - 'computed_at' - 'training_load_evaluated_at' AS r
       FROM oura_daily_derived d WHERE user_id = $1 ORDER BY day`, [USER])).rows.map(x => x.r)

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${today}T12:00:00+10:00`) })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, is_admin, is_active) VALUES ($1,$2,'x',$3,true,true)`, [USER, 'backfill-lost-4548@example.com', TZ])
    const { seedShadowHistory } = await import('@/lib/health/__tests__/shadow-readiness-seed')
    await seedShadowHistory(pool, USER, { end: today, days: 45, tz: TZ, seed: 4570 })
  }, 120_000)
  afterAll(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })
  beforeEach(async () => {
    vi.restoreAllMocks()
    await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [USER])
  })

  it('a lost movement read of today stores what a clean backfill stores, and fails no day', async () => {
    const healthy = await run()
    expect(healthy.days.every(d => !d.error)).toBe(true)
    const clean = await rows()
    expect(clean.length).toBeGreaterThan(0)
    await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [USER])

    const { getRepository } = await import('@/lib/data')
    const repo = await getRepository()
    // Today's own read only: a finished day (yesterday) throws on a lost movement read, on `main` too.
    const real = repo.getPerMinuteMovementSeries.bind(repo)
    vi.spyOn(repo, 'getPerMinuteMovementSeries').mockImplementation((u: string, from: string, to: string) =>
      to === today ? Promise.reject(new Error('connection terminated unexpectedly')) : real(u, from, to))
    const lost = await run()
    expect(repo.getPerMinuteMovementSeries).toHaveBeenCalled()
    expect(lost.days.filter(d => d.error)).toEqual([])
    expect(await rows()).toEqual(clean)
  }, 120_000)

  it('a lost read a stored row is built on (recovery contributors) still fails the day and stores nothing for it', async () => {
    const { getRepository } = await import('@/lib/data')
    const repo = await getRepository()
    vi.spyOn(repo, 'getRecoveryContributors').mockRejectedValue(new Error('connection terminated unexpectedly'))
    const lost = await run()
    expect(lost.days.every(d => d.error)).toBe(true)
    expect(await rows()).toEqual([])
  }, 120_000)
})
