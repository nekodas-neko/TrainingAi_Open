// #4548 — the night-arrival fill (`scoreFinishedDayReadiness`, through `buildDayAudit`) does not fill a
// finished night from an empty stand-in: a lost read fails the fill, the day waits, and the next clean
// pass fills exactly what a never-failed fill does. A display-only audit keeps answering, marked.
// Real Postgres (skips without DATABASE_URL), made-up account, clock held at local midday, no model call.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { shiftDateStr } from '@trainingai/shared/date-utils'
// One fixed local day for the whole file: nothing here reads the real clock, so the golden and the
// seeded history never age (the clock is faked at this day's local midday before anything runs).
const PINNED_DAY = '2026-11-18'

const fail = vi.hoisted(() => ({ method: null as string | null, nth: 1, calls: 0, hits: 0, real: null as unknown }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const wrap = <R extends object>(repo: R): R => new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        if (fail.method === name && ++fail.calls === fail.nth) {
          fail.method = null
          fail.hits++
          return Promise.reject(new Error('connection terminated unexpectedly'))
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  })
  return { ...actual, getRepository: async () => { const r = await actual.getRepository(); fail.real = r; return wrap(r) } }
})

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-000000454810'

describe.skipIf(!canRun)('the night-arrival fill and the day audit with a lost read (#4548)', () => {
  let pool: import('pg').Pool
  const today = PINNED_DAY
  const day = shiftDateStr(today, -1)
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)
  const rowsOf = async () => (await pool.query(
    `SELECT to_jsonb(d) - 'id' - 'user_id' - 'created_at' - 'updated_at' - 'computed_at' - 'training_load_evaluated_at' AS r
       FROM oura_daily_derived d WHERE user_id = $1 ORDER BY day`, [U])).rows.map(x => x.r)
  const fill = async () => {
    const { getRepository } = await import('@/lib/data')
    const { scoreFinishedDayReadiness } = await import('../night-readiness')
    return scoreFinishedDayReadiness(await getRepository(), U, day, TZ, MIDDAY)
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `night-fill-lost-${U}@example.com`, TZ])
    const { seedShadowHistory } = await import('./shadow-readiness-seed')
    await seedShadowHistory(pool, U, { end: today, days: 45, tz: TZ })
  }, 120_000)
  afterAll(async () => { vi.useRealTimers(); if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => { fail.method = null; fail.nth = 1; fail.calls = 0; fail.hits = 0; await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [U]) })
  afterEach(() => { fail.method = null; vi.restoreAllMocks() })

  it('a healthy fill stores the day (and an audit with nothing lost carries no mark)', async () => {
    expect(await fill()).toBe(true)
    const rows = await rowsOf()
    expect(rows.find(r => String((r as { day: string }).day).startsWith(day))).toMatchObject({ readiness_score: expect.any(Number) })
    const { getRepository } = await import('@/lib/data')
    const { buildDayAudit } = await import('@trainingai/shared/health/score-audit/build-day-audit')
    const audit = await buildDayAudit({ repo: await getRepository(), userId: U, date: day, tz: TZ, onDegraded: () => {} })
    expect(audit).not.toHaveProperty('degraded')
  }, 60_000)

  // [method, nth, name]
  const CASES: [string, number, string][] = [
    ['getUserGoals', 1, 'goals'],
    ['getRecoveryContributors', 1, 'recovery contributors'],
    ['getOvernightRecoveryHours', 1, 'overnight recovery'],
    ['getOuraCloudSwitchDay', 1, 'switch day'],
    ['getHrForWindow', 3, "yesterday's activity"],
  ]
  for (const [method, nth, name] of CASES) {
    it(`${name} lost once: the night is not filled, a display-only audit still answers marked, and the next clean fill is identical to a never-failed one`, async () => {
      expect(await fill()).toBe(true)
      const healthy = await rowsOf()
      await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [U])

      fail.method = method; fail.nth = nth
      await expect(fill()).rejects.toThrow()
      expect(fail.hits).toBe(1)
      expect(await rowsOf()).toEqual([])

      // A display-only audit keeps answering with the stand-in, and says what it lost.
      const { getRepository } = await import('@/lib/data')
      const { buildDayAudit } = await import('@trainingai/shared/health/score-audit/build-day-audit')
      fail.method = method; fail.nth = nth; fail.calls = 0
      const lost = new Set<string>()
      const audit = await buildDayAudit({ repo: await getRepository(), userId: U, date: day, tz: TZ, onDegraded: n => lost.add(n) })
      expect(audit.degraded).toEqual([name])
      expect([...lost]).toEqual([name])
      expect(audit.pillars.length).toBeGreaterThan(0)

      expect(await fill()).toBe(true)
      expect(await rowsOf()).toEqual(healthy)
    }, 120_000)
  }

  it('the nights\' own device lookup failing once fails the fill too, and a display-only audit names it', async () => {
    expect(await fill()).toBe(true)
    const healthy = await rowsOf()
    await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [U])
    const { getRepository } = await import('@/lib/data')
    await getRepository()
    const real = fail.real as { getOuraCloudSwitchDay: () => Promise<string | null> }
    // Both lookups in one fill (the audit's own and the sleep read's) fail the one rejected call: the first one.
    vi.spyOn(real, 'getOuraCloudSwitchDay').mockRejectedValue(new Error('connection terminated unexpectedly'))
    await expect(fill()).rejects.toThrow()
    expect(await rowsOf()).toEqual([])
    vi.restoreAllMocks()
    expect(await fill()).toBe(true)
    expect(await rowsOf()).toEqual(healthy)
  }, 120_000)
})
