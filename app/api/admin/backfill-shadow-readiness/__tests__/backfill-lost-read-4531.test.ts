// #4531 — the back-fill route shows the days a failed read makes it skip. Real Postgres (skips without
// DATABASE_URL), made-up admin user, one repository read rejects once. Auth and rate limit are the
// route's own, unchanged.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

const failOnce = vi.hoisted(() => ({ method: null as string | null }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const wrap = <R extends object>(repo: R): R => new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        if (failOnce.method === name) {
          failOnce.method = null
          return Promise.reject(new Error('connection terminated unexpectedly'))
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  })
  return { ...actual, getRepository: async () => wrap(await actual.getRepository()) }
})
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const U = '00000000-0000-4000-8000-000000453104'
const TZ = 'Australia/Brisbane'
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000453104', timezone: 'Australia/Brisbane', isAdmin: true } })) }))

describe.skipIf(!canRun)('backfill-shadow-readiness shows skipped days (#4531)', () => {
  let pool: import('pg').Pool
  let today: string
  let shiftDateStr: typeof import('@trainingai/shared/date-utils').shiftDateStr
  const stored = async () => (await pool.query(`SELECT date::text AS date FROM shadow_readiness WHERE user_id = $1`, [U])).rows
  const call = async (params: string) => {
    const { POST } = await import('../route')
    const { NextRequest } = await import('next/server')
    return (await POST(new NextRequest(`http://localhost/api/admin/backfill-shadow-readiness?${params}`, { method: 'POST' }))).json()
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const dateUtils = await import('@trainingai/shared/date-utils')
    const { seedShadowHistory } = await import('@/lib/health/__tests__/shadow-readiness-seed')
    pool = getPool()
    shiftDateStr = dateUtils.shiftDateStr
    today = dateUtils.todayInTz(TZ)
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, is_active, is_admin) VALUES ($1, $2, 'x', $3, true, true)`, [U, `backfill-lost-${U}@example.com`, TZ])
    await seedShadowHistory(pool, U, { end: shiftDateStr(today, -1), days: 60, tz: TZ })
  }, 60_000)
  afterAll(async () => { if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    failOnce.method = null
    await pool.query(`DELETE FROM shadow_readiness WHERE user_id = $1`, [U])
    const { _resetRateLimitL1, _awaitRateLimitFlushes } = await import('@/lib/rate-limit')
    await _awaitRateLimitFlushes(); _resetRateLimitL1()
    await pool.query(`DELETE FROM rate_limits WHERE key LIKE '%backfill-shadow-readiness%'`)
  })

  it('a write with a read lost: skipped days are listed, not counted as scored or written', async () => {
    failOnce.method = 'getUserGoals'
    const body = await call(`from=${shiftDateStr(today, -3)}&to=${shiftDateStr(today, -1)}&dryRun=false`)
    expect(body.summary).toMatchObject({ daysExamined: 3, scored: 0, unscored: 0, skippedLostRead: 3, written: 0 })
    expect(body.skippedLostRead).toEqual([shiftDateStr(today, -3), shiftDateStr(today, -2), shiftDateStr(today, -1)])
    for (const d of body.days) expect(d.lostReads).toEqual(['goals'])
    expect(await stored()).toHaveLength(0)
  }, 90_000)

  it('a dry run says which days a write would skip', async () => {
    failOnce.method = 'getUserGoals'
    const body = await call(`from=${shiftDateStr(today, -2)}&to=${shiftDateStr(today, -1)}`)
    expect(body.dryRun).toBe(true)
    expect(body.summary.skippedLostRead).toBe(2)
    expect(body.skippedLostRead).toHaveLength(2)
    expect(await stored()).toHaveLength(0)
  }, 60_000)

  it('a healthy run reports none skipped, and scored plus unscored equal the days examined', async () => {
    const body = await call(`from=${shiftDateStr(today, -3)}&to=${shiftDateStr(today, -1)}&dryRun=false`)
    expect(body.skippedLostRead).toEqual([])
    expect(body.summary.skippedLostRead).toBe(0)
    expect(body.summary.scored + body.summary.unscored).toBe(body.summary.daysExamined)
    expect(body.summary.written).toBe(3)
    for (const d of body.days) expect(d.lostReads).toEqual([])
  }, 90_000)
})
