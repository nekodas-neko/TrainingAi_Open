// #4548 — the night-arrival fill (`scoreFinishedDayReadiness`, through `buildDayAudit`) does not fill a
// finished night from an empty stand-in: a lost read fails the fill, the day waits, and the next clean
// pass fills exactly what a never-failed fill does. A display-only audit keeps answering, marked.
// Real Postgres (skips without DATABASE_URL), made-up account, clock held at local midday, no model call.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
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

  holdClockAtMiddayOf(today, TZ)
  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `night-fill-lost-${U}@example.com`, TZ])
    const { seedShadowHistory } = await import('./shadow-readiness-seed')
    await seedShadowHistory(pool, U, { end: today, days: 45, tz: TZ })
  }, 120_000)
  afterAll(async () => { if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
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

  // [method, nth, name, stops]: `stops` is whether a stored row is built on the read (`STORED_ROW_READS`); a
  // read that feeds only served figures (goals) is named but does not stop the fill.
  const CASES: [string, number, string, boolean][] = [
    ['getUserGoals', 1, 'goals', false],
    ['getRecoveryContributors', 1, 'recovery contributors', true],
    ['getOvernightRecoveryHours', 1, 'overnight recovery', true],
    ['getOuraCloudSwitchDay', 1, 'switch day', true],
    ['getHrForWindow', 3, "yesterday's activity", true],
  ]
  for (const [method, nth, name, stops] of CASES) {
    it(`${name} lost once: ${stops ? 'the night is not filled' : 'the fill stores what it always did'}, a display-only audit still answers marked, and the next clean fill is identical to a never-failed one`, async () => {
      expect(await fill()).toBe(true)
      const healthy = await rowsOf()
      await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [U])

      fail.method = method; fail.nth = nth
      if (stops) {
        await expect(fill()).rejects.toThrow()
        expect(fail.hits).toBe(1)
        expect(await rowsOf()).toEqual([])
      } else {
        await expect(fill()).resolves.toBe(true)
        expect(fail.hits).toBe(1)
        expect(await rowsOf()).toEqual(healthy)
        await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [U])
      }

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

  // ── The audit's own hooks, one at a time ─────────────────────────────────────────────────────
  type Hooked = { listSleepSessions: (...a: unknown[]) => Promise<unknown> }
  const auditWith = async (onDegraded?: (n: string) => void, date = day) => {
    const { getRepository } = await import('@/lib/data')
    const { buildDayAudit } = await import('@trainingai/shared/health/score-audit/build-day-audit')
    return buildDayAudit({ repo: await getRepository(), userId: U, date, tz: TZ, onDegraded })
  }

  it("the audit's own nights read telling it the switch-day lookup was lost is named alone, and fails a storing audit", async () => {
    const { getRepository } = await import('@/lib/data')
    const real = (await getRepository(), fail.real) as Hooked
    const orig = real.listSleepSessions.bind(real)
    // Only the audit's own nights read (the first one that carries the hook) is told; the switch-day lookup itself works.
    let told = false
    vi.spyOn(real, 'listSleepSessions').mockImplementation(async (...a: unknown[]) => {
      const rows = await orig(...a)
      const hook = (a[3] as { onSwitchDayUnread?: () => void } | undefined)?.onSwitchDayUnread
      if (hook && !told) { told = true; hook() }
      return rows
    })
    const lost: string[] = []
    const audit = await auditWith(n => lost.push(n))
    expect(told).toBe(true)
    expect(audit.degraded).toEqual(['switch day'])
    expect(lost).toEqual(['switch day'])
    told = false
    await expect(auditWith()).rejects.toThrow(/switch day/)
  }, 60_000)

  it("two lost reads name both, sorted, whichever was lost first", async () => {
    const { getRepository } = await import('@/lib/data')
    const real = (await getRepository(), fail.real) as Record<string, (...a: unknown[]) => Promise<unknown>>
    // 'recovery contributors' is read before 'overnight recovery'; sorted, the later one comes first.
    vi.spyOn(real, 'getRecoveryContributors').mockRejectedValueOnce(new Error('x'))
    vi.spyOn(real, 'getOvernightRecoveryHours').mockRejectedValueOnce(new Error('x'))
    const lost: string[] = []
    const audit = await auditWith(n => lost.push(n))
    expect(audit.degraded).toEqual(['overnight recovery', 'recovery contributors'])
  }, 60_000)

  it("a display audit of TODAY names the live path's lost reads; a storing audit of today names them too and still answers", async () => {
    // The audit's own `listActivityLogs` is call 1; the live activity load's is call 2 (today's path answers an empty list).
    fail.method = 'listActivityLogs'; fail.nth = 2; fail.calls = 0
    const lost: string[] = []
    const audit = await auditWith(n => lost.push(n), today)
    expect(fail.hits).toBe(1)
    expect(audit.degraded).toEqual(['treadmill steps'])
    fail.method = 'listActivityLogs'; fail.nth = 2; fail.calls = 0
    // Treadmill steps feed only a served figure (`STORED_ROW_READS`): a storing audit does not stop for it.
    const storing = await auditWith(undefined, today)
    expect(storing.degraded).toEqual(['treadmill steps'])
  }, 60_000)
})
