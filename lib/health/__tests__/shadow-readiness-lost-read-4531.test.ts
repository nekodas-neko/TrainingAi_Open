// #4531 — a shadow readiness day whose inputs lost a read is not written. Real Postgres (skips without
// DATABASE_URL), made-up user, no model call. One repository read, by name, rejects once; everything
// else is the real repository. The clock is held at local midday so a run across midnight cannot
// score a different day than the one seeded.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'

const failOnce = vi.hoisted(() => ({ method: null as string | null, hits: 0, hrProfile: false }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const wrap = <R extends object>(repo: R): R => new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        if (failOnce.method === name) {
          failOnce.method = null
          failOnce.hits++
          return Promise.reject(new Error('connection terminated unexpectedly'))
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  })
  return { ...actual, getRepository: async () => wrap(await actual.getRepository()) }
})
// resolveHrProfile has its own fallbacks; this lets one run of it reject, as a lost read would.
vi.mock('@trainingai/shared/health/hr-profile', async importOriginal => {
  const actual = await importOriginal<typeof import('@trainingai/shared/health/hr-profile')>()
  return {
    ...actual,
    resolveHrProfile: (...args: Parameters<typeof actual.resolveHrProfile>) => {
      if (failOnce.hrProfile) { failOnce.hrProfile = false; failOnce.hits++; return Promise.reject(new Error('lost')) }
      return actual.resolveHrProfile(...args)
    },
  }
})
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-000000453101'

describe.skipIf(!canRun)('shadow readiness: a day that lost a read is not written (#4531)', () => {
  let pool: import('pg').Pool
  const today = todayInTz(TZ)
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)
  const stored = async (date = today) => (await pool.query(
    `SELECT shadow_readiness, units, computed_at FROM shadow_readiness WHERE user_id = $1 AND date = $2`, [U, date])).rows

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `shadow-lost-read-${U}@example.com`, TZ])
    const { seedShadowHistory } = await import('./shadow-readiness-seed')
    await seedShadowHistory(pool, U, { end: shiftDateStr(today, -1), days: 60, tz: TZ })
  }, 60_000)

  afterAll(async () => {
    vi.useRealTimers()
    if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) // cascades to shadow_readiness
  })

  beforeEach(async () => {
    failOnce.method = null; failOnce.hits = 0; failOnce.hrProfile = false
    await pool.query(`DELETE FROM shadow_readiness WHERE user_id = $1`, [U])
  })
  afterEach(() => { failOnce.method = null; failOnce.hrProfile = false })

  const run = async () => (await import('../shadow-readiness-service')).runShadowReadinessForDate(U, TZ, today, 'daily')

  it('a healthy day is written in full, with nothing lost', async () => {
    const row = await run()
    expect(row.lostReads).toEqual([])
    const rows = await stored()
    expect(rows).toHaveLength(1)
    expect(rows[0].units['body.fuel'].score).not.toBeNull()
  }, 60_000)

  // One read behind the energy balance, then the other reads the service answers with an empty value.
  const CASES: [string, string, string][] = [
    ['a read behind the energy balance', 'listActivityLogs', 'activity'],
    ['the user goals', 'getUserGoals', 'goals'],
    ['the food summary', 'listFoodLogsSummary', 'food'],
    ['the active program', 'getActiveProgram', 'program'],
    ['the recovery contributors', 'getRecoveryContributors', 'recovery contributors'],
    ['the overnight recovery hours', 'getOvernightRecoveryHours', 'recovery hours'],
    ['the meal-logging completeness', 'listMealLoggingCompleteness', 'meal logging'],
  ]
  for (const [label, method, lost] of CASES) {
    it(`${label} failing once: the day is not written, and the next healthy run writes it`, async () => {
      failOnce.method = method
      const row = await run()
      expect(failOnce.hits).toBe(1)
      expect(row.lostReads).toContain(lost)
      expect(await stored()).toHaveLength(0)
      const again = await run()
      expect(again.lostReads).toEqual([])
      expect(await stored()).toHaveLength(1)
    }, 60_000)
  }

  it('the heart-rate profile failing once: the day is not written', async () => {
    failOnce.hrProfile = true
    const row = await run()
    expect(row.lostReads).toContain('heart rate profile')
    expect(await stored()).toHaveLength(0)
  }, 60_000)

  it('a lost read leaves an earlier clean row for the day untouched', async () => {
    await run()
    const before = (await stored())[0]
    failOnce.method = 'listActivityLogs'
    await run()
    const after = await stored()
    expect(after).toHaveLength(1)
    expect(after[0].computed_at.getTime()).toBe(before.computed_at.getTime())
    expect(after[0].shadow_readiness).toBe(before.shadow_readiness)
  }, 60_000)

  it('a replay skips the days that lost a read and reports them, writing the rest', async () => {
    const { replayShadowReadiness } = await import('../shadow-readiness-service')
    const to = shiftDateStr(today, -1)
    const from = shiftDateStr(today, -3)
    failOnce.method = 'getUserGoals'
    const res = await replayShadowReadiness(U, from, to, { tz: TZ, write: true })
    expect(res.written).toBe(0)
    expect(res.skippedLostRead).toHaveLength(3)
    const clean = await replayShadowReadiness(U, from, to, { tz: TZ, write: true })
    expect(clean.written).toBe(3)
    expect(clean.skippedLostRead).toEqual([])
  }, 90_000)
})
