// #4548 — a display route whose switch-day lookup failed once still answers (as "no switch", as before),
// and names the loss: `degraded: ['switch day']`. A lookup that works adds no key. The activity day load
// reports a lost treadmill-steps read of today to its caller and still throws for a finished day.
// Real Postgres (skips without DATABASE_URL), made-up account, clock held at local midday, no model call.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { shiftDateStr } from '@trainingai/shared/date-utils'
// One fixed local day for the whole file: nothing here reads the real clock, so the golden and the
// seeded history never age (the clock is faked at this day's local midday before anything runs).
const PINNED_DAY = '2026-11-18'
import { expectPhoneReadsMarked } from '@/lib/__tests__/helpers/phone-schemas'

const fail = vi.hoisted(() => ({ method: null as string | null, hits: 0 }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const wrap = <R extends object>(repo: R): R => new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        if (fail.method === name) { fail.method = null; fail.hits++; return Promise.reject(new Error('connection terminated unexpectedly')) }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  })
  return { ...actual, getRepository: async () => wrap(await actual.getRepository()) }
})
const authUser = { id: '' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-000000454820'

describe.skipIf(!canRun)('display routes name a lost switch-day lookup (#4548)', () => {
  let pool: import('pg').Pool
  const today = PINNED_DAY
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)
  const SUP = '00000000-0000-4000-8000-000000454821'

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    authUser.id = U
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `switch-day-${U}@example.com`, TZ])
    const { seedShadowHistory } = await import('@/lib/health/__tests__/shadow-readiness-seed')
    await seedShadowHistory(pool, U, { end: today, days: 20, tz: TZ })
  }, 120_000)
  afterAll(async () => { vi.useRealTimers(); if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(() => { fail.method = null; fail.hits = 0 })

  const json = async (res: Response) => JSON.parse(JSON.stringify(await res.json())) as Record<string, unknown>

  it('dose-vitals: healthy carries no mark; a lost lookup answers the same figures, marked', async () => {
    const { GET } = await import('@/app/api/health/dose-vitals/route')
    const req = () => new NextRequest('http://localhost/api/health/dose-vitals?days=14')
    const healthy = await json(await GET(req()))
    expect(healthy).not.toHaveProperty('degraded')
    fail.method = 'getOuraCloudSwitchDay'
    const marked = await json(await GET(req()))
    expect(fail.hits).toBe(1)
    expect(marked.degraded).toEqual(['switch day'])
    const { degraded: _d, ...rest } = marked
    expect(rest).toEqual(healthy)
    expect(await expectPhoneReadsMarked('dose-vitals', healthy, marked)).toBe(true)
  }, 60_000)

  it('heart-response: healthy carries no mark; a lost lookup answers the same figures, marked', async () => {
    const { GET } = await import('@/app/api/supplements/[id]/heart-response/route')
    const call = () => GET(new NextRequest(`http://localhost/api/supplements/${SUP}/heart-response`), { params: Promise.resolve({ id: SUP }) })
    const healthy = await json(await call())
    expect(healthy).not.toHaveProperty('degraded')
    fail.method = 'getOuraCloudSwitchDay'
    const marked = await json(await call())
    expect(marked.degraded).toEqual(['switch day'])
    const { degraded: _d, ...rest } = marked
    expect(rest).toEqual(healthy)
    expect(await expectPhoneReadsMarked('heart-response', healthy, marked)).toBe(true)
  }, 60_000)

  it('day-log: healthy carries no mark; a lost lookup is named beside whatever else was lost', async () => {
    const { GET } = await import('@/app/api/day-log/route')
    const date = shiftDateStr(today, -1).replace(/-/g, '/')
    const call = () => GET(new NextRequest(`http://localhost/api/day-log?date=${date}`))
    const healthy = await json(await call())
    expect(healthy).not.toHaveProperty('degraded')
    fail.method = 'getOuraCloudSwitchDay'
    const marked = await json(await call())
    expect(marked.degraded).toEqual(['switch day'])
    // The phone parses the healthy answer, and parses the marked one the same way.
    expect(await expectPhoneReadsMarked('day-log', healthy, marked)).toBe(true)
  }, 60_000)

  it("day-log for TODAY (the live branch) names a lost read of today's live score, and a healthy one carries no mark", async () => {
    const { GET } = await import('@/app/api/day-log/route')
    const date = today.replace(/-/g, '/')
    const call = () => GET(new NextRequest(`http://localhost/api/day-log?date=${date}`))
    const healthy = await json(await call())
    expect(healthy).not.toHaveProperty('degraded')
    fail.method = 'getPerMinuteMovementSeries'
    const marked = await json(await call())
    expect(fail.hits).toBe(1)
    expect(marked.degraded).toContain('movement')
    expect(await expectPhoneReadsMarked('day-log', healthy, marked)).toBe(true)
  }, 60_000)

  it('the live activity load names a lost treadmill-steps read of today, and a finished day still throws', async () => {
    const { getRepository } = await import('@/lib/data')
    const { loadActivityDay } = await import('@trainingai/shared/health/activity-day-load')
    const repo = await getRepository()
    const lost: string[] = []
    fail.method = 'listActivityLogs'
    const day = await loadActivityDay(repo, U, TZ, today, { onDegraded: n => lost.push(n) })
    expect(lost).toEqual(['treadmill steps'])
    expect(day).toBeTruthy()
    const none: string[] = []
    await loadActivityDay(repo, U, TZ, today, { onDegraded: n => none.push(n) })
    expect(none).toEqual([])
    fail.method = 'listActivityLogs'
    await expect(loadActivityDay(repo, U, TZ, shiftDateStr(today, -1), { onDegraded: n => none.push(n) })).rejects.toThrow()
    expect(none).toEqual([])
  }, 60_000)
})
