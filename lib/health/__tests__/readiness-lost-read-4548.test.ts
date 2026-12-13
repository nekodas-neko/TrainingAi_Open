// #4548 — the live readiness payload does not store a row built on a read that failed once.
// Real Postgres (skips without DATABASE_URL), made-up accounts, no model call. One repository read, by
// name, rejects once; everything else is the real repository. The clock is held at local midday.
//
// Healthy passes are compared with a golden file written on `main` (WRITE_GOLDEN_4548=1 on main's code):
// the whole response and every `oura_daily_derived` row, minus ids and write stamps, must be identical.
// (WRITE_GOLDEN_4548=<path> writes the file there; the source tree is write-guarded under test.)
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { readFileSync, writeFileSync } from 'node:fs'
import { AsyncLocalStorage } from 'node:async_hooks'
import { resolve } from 'node:path'
import { shiftDateStr } from '@trainingai/shared/date-utils'
// One fixed local day for the whole file: nothing here reads the real clock, so the golden and the
// seeded history never age (the clock is faked at this day's local midday before anything runs).
const PINNED_DAY = '2026-11-18'
import { expectPhoneReadsMarked } from '@/lib/__tests__/helpers/phone-schemas'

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
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const ids = {
  full: '00000000-0000-4000-8000-000000454801',
  partial: '00000000-0000-4000-8000-000000454802',
  none: '00000000-0000-4000-8000-000000454803',
  awaiting: '00000000-0000-4000-8000-000000454804',
}
const GOLDEN = resolve(__dirname, 'fixtures/readiness-healthy-4548.golden.json')

describe.skipIf(!canRun)('the readiness payload withholds a row built on a lost read (#4548)', () => {
  let pool: import('pg').Pool
  const today = PINNED_DAY
  const yesterday = shiftDateStr(today, -1)
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)

  const rowsOf = async (user: string) => (await pool.query(
    `SELECT to_jsonb(d) - 'id' - 'user_id' - 'created_at' - 'updated_at' - 'computed_at' - 'training_load_evaluated_at' AS r
       FROM oura_daily_derived d WHERE user_id = $1 ORDER BY day`, [user])).rows.map(x => x.r as Record<string, unknown>)
  const rowOn = (rows: Record<string, unknown>[], day: string) => rows.find(r => String(r.day).startsWith(day))

  // The background finalise is fire-and-forget: wait for that pass itself, not for a quiet moment.
  const settled = async (user: string) => {
    const { whenBackgroundFinaliseIdle } = await import('../activity-finalise')
    await whenBackgroundFinaliseIdle(user)
  }
  const pass = async (user: string, known?: string | null) => {
    const { buildReadinessPayload } = await import('../readiness-payload')
    const response = await buildReadinessPayload(user, TZ, known)
    await settled(user)
    return { response, rows: await rowsOf(user) }
  }
  const reset = async (user: string) => { await pool.query(`DELETE FROM oura_daily_derived WHERE user_id = $1`, [user]) }

  holdClockAtMiddayOf(today, TZ)
  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    const { seedShadowHistory } = await import('./shadow-readiness-seed')
    for (const [k, id] of Object.entries(ids)) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [id])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [id, `readiness-lost-${k}-4548@example.com`, TZ])
    }
    await seedShadowHistory(pool, ids.full, { end: today, days: 45, tz: TZ })
    await seedShadowHistory(pool, ids.partial, { end: today, days: 45, tz: TZ, seed: 4549 })
    await pool.query(`UPDATE sleep_sessions SET partial_night_at = $2 WHERE user_id = $1 AND date = $3`, [ids.partial, MIDDAY, today])
    await seedShadowHistory(pool, ids.awaiting, { end: yesterday, days: 45, tz: TZ, seed: 4550 })
  }, 120_000)

  afterAll(async () => {
    if (canRun) for (const id of Object.values(ids)) await pool.query(`DELETE FROM users WHERE id = $1`, [id])
  })

  beforeEach(async () => {
    fail.method = null; fail.nth = 1; fail.calls = 0; fail.hits = 0
    const { resetWithheldWriteReports } = await import('../withheld-write-report')
    resetWithheldWriteReports()
    const { reportServerError } = await import('@/lib/observability')
    vi.mocked(reportServerError).mockClear()
    for (const id of Object.values(ids)) await reset(id)
  })
  afterEach(() => { fail.method = null; vi.restoreAllMocks() })

  // ── Healthy: identical to main, no mark ─────────────────────────────────────────────────────
  const SCENARIOS: { name: string; user: string; known?: string | null }[] = [
    { name: 'no wearable at all', user: ids.none },
    { name: 'a ring with a full night', user: ids.full },
    { name: 'a ring with a partial night', user: ids.partial },
    { name: 'an account before its switch day', user: ids.full, known: shiftDateStr(today, 30) },
    { name: 'an account after its switch day', user: ids.full, known: shiftDateStr(today, -20) },
    { name: 'a finished day awaiting its night', user: ids.awaiting },
  ]
  it('a healthy pass answers and stores exactly what main does, and carries no mark', async () => {
    const got: Record<string, unknown> = {}
    for (const sc of SCENARIOS) {
      await reset(sc.user)
      const { response, rows } = await pass(sc.user, sc.known)
      expect(response, sc.name).not.toHaveProperty('degraded')
      got[sc.name] = { response, rows }
    }
    const json = JSON.parse(JSON.stringify(got))
    if (process.env.WRITE_GOLDEN_4548) {
      // The source tree is write-guarded in tests: write beside the scratchpad, then copy it in by hand.
      writeFileSync(process.env.WRITE_GOLDEN_4548, JSON.stringify(json, null, 1) + '\n')
      return
    }
    expect(json).toEqual(JSON.parse(readFileSync(GOLDEN, 'utf8')))
  }, 120_000)

  it('a person with legitimately no data is never marked and stores as it always did', async () => {
    const { response } = await pass(ids.none)
    expect(response).not.toHaveProperty('degraded')
    expect(response.score).toBeNull()
  }, 60_000)

  // ── Each read lost once ─────────────────────────────────────────────────────────────────────
  // [method, nth, name, pillars withheld]. `nth` skips an earlier call to the same method that is not the read.
  const CASES: [string, number, string, ('readiness' | 'sleep')[]][] = [
    ['getRecoveryContributors', 1, 'recovery contributors', ['readiness']],
    ['getOvernightRecoveryHours', 1, 'overnight recovery', ['readiness']],
    ['getOuraCloudSwitchDay', 1, 'switch day', ['readiness', 'sleep']],
    ['getHrForWindow', 2, "yesterday's activity", ['readiness']],
    // A stand-in max HR also makes yesterday's finalise refuse (the careful path, unchanged), and yesterday's
    // activity is readiness's activity-balance input: both are named, and readiness is withheld.
    ['listFitnessTests', 1, "heart rate profile|yesterday's activity", ['readiness']],
    // Named, never stopping a write: they feed only what is served, not a row this payload stores.
    ['getUserGoals', 1, 'goals', []],
    ['getPerMinuteMovementSeries', 1, 'movement', []],
    ['listActivityLogs', 1, 'treadmill steps', []],
    ['listDoseEvents', 1, 'doses', []],
    ['getOuraCloudMetChangedAt', 1, 'activity re-check', []],
  ]
  for (const [method, nth, name, withheld] of CASES) {
    it(`${name.replace('|', ' + ')}: named${withheld.length ? `, ${withheld.join(' and ')} not stored` : ', rows stored as ever'}; the next clean pass stores what a never-failed pass stores`, async () => {
      const { reportServerError } = await import('@/lib/observability')
      const healthy = await pass(ids.full)
      expect(rowOn(healthy.rows, today)?.readiness_score).toBeTruthy()
      expect(rowOn(healthy.rows, today)?.sleep_score).toBeTruthy()
      await reset(ids.full)

      fail.method = method; fail.nth = nth
      const lost = await pass(ids.full)
      expect(fail.hits).toBe(1)
      expect(lost.response.degraded).toEqual(name.split('|').sort())
      const row = rowOn(lost.rows, today)
      const base = rowOn(healthy.rows, today)!
      for (const pillar of ['readiness', 'sleep'] as const) {
        const col = pillar === 'readiness' ? 'readiness_score' : 'sleep_score'
        if (withheld.includes(pillar)) expect(row?.[col] ?? null, `${pillar} stored`).toBeNull()
        else expect(row?.[col], `${pillar} withheld`).toEqual(base[col])
      }
      if (withheld.length === 0) expect(lost.rows).toEqual(healthy.rows)
      // One report for a withheld write, and none for a mark that withholds nothing.
      const reports = vi.mocked(reportServerError).mock.calls.filter(c => (c[1] as { url?: string })?.url === 'readiness-score:lost-read')
      expect(reports).toHaveLength(withheld.length ? 1 : 0)

      // The next clean pass stores exactly what a never-failed pass stores.
      await reset(ids.full)
      const again = await pass(ids.full)
      expect(again.response).not.toHaveProperty('degraded')
      expect(again.rows).toEqual(healthy.rows)
    }, 120_000)
  }

  it('the nights\' own device lookup failing once is the switch-day read too: named, nothing stored', async () => {
    const healthy = await pass(ids.full, null)
    await reset(ids.full)
    const { getRepository } = await import('@/lib/data')
    await getRepository()
    // The lookup is also made by other reads of the same pass (the heart rate profile's sleep read), and
    // whichever reached it first used to take the one rejection. Reject it only for the payload's own
    // nights read: that call carries the hook, and its async context says so.
    type Real = {
      getOuraCloudSwitchDay: (u: string) => Promise<string | null>
      listSleepSessions: (...a: unknown[]) => Promise<unknown>
    }
    const real = fail.real as Real
    const fromPayload = new AsyncLocalStorage<boolean>()
    const listSleep = real.listSleepSessions.bind(real)
    const switchDay = real.getOuraCloudSwitchDay.bind(real)
    let rejected = false
    vi.spyOn(real, 'listSleepSessions').mockImplementation((...a: unknown[]) =>
      (a[3] as { onSwitchDayUnread?: () => void } | undefined)?.onSwitchDayUnread ? fromPayload.run(true, () => listSleep(...a)) : listSleep(...a))
    vi.spyOn(real, 'getOuraCloudSwitchDay').mockImplementation(async (u: string) => {
      if (fromPayload.getStore() && !rejected) { rejected = true; throw new Error('connection terminated unexpectedly') }
      return switchDay(u)
    })
    const lost = await pass(ids.full, null)
    expect(rejected).toBe(true)
    expect(lost.response.degraded).toEqual(['switch day'])
    expect(rowOn(lost.rows, today)?.readiness_score ?? null).toBeNull()
    expect(rowOn(lost.rows, today)?.sleep_score ?? null).toBeNull()
    await reset(ids.full)
    const again = await pass(ids.full, null)
    expect(again.rows).toEqual(healthy.rows)
  }, 120_000)

  it("yesterday's Activity row is not stored from a lost switch-day lookup behind it; the figure is still served", async () => {
    const healthy = await pass(ids.full)
    const stored = rowOn(healthy.rows, yesterday)
    expect(stored?.activity_contributors, "a healthy pass stores yesterday's Activity row").toBeTruthy()
    await reset(ids.full)

    // Reject the one switch-day lookup made for yesterday's Activity load: the payload's own scoring of yesterday
    // (its stack holds `loadActivityDay` under `buildReadinessPayload`; the background pass has no
    // `buildReadinessPayload` above it). Reading the stack needs a deep trace limit.
    const { getRepository } = await import('@/lib/data')
    await getRepository()
    const real = fail.real as { getOuraCloudSwitchDay: (u: string) => Promise<string | null> }
    const switchDay = real.getOuraCloudSwitchDay.bind(real)
    const limit = Error.stackTraceLimit
    Error.stackTraceLimit = 60
    let rejected = 0
    vi.spyOn(real, 'getOuraCloudSwitchDay').mockImplementation(async (u: string) => {
      const stack = new Error().stack ?? ''
      if (rejected === 0 && /loadActivityDay/.test(stack) && /buildReadinessPayload/.test(stack)) { rejected++; throw new Error('connection terminated unexpectedly') }
      return switchDay(u)
    })
    let lost: Awaited<ReturnType<typeof pass>>
    try { lost = await pass(ids.full) } finally { Error.stackTraceLimit = limit }
    expect(rejected, "the lookup behind yesterday's load was rejected").toBe(1)
    expect(lost.response.degraded).toEqual(['switch day'])
    // What was served is what a healthy pass served (the figure is not lowered by the loss)...
    const { degraded: _d, ...servedLost } = JSON.parse(JSON.stringify(lost.response)) as Record<string, unknown>
    expect(servedLost.readinessDisplayScore).toEqual(JSON.parse(JSON.stringify(healthy.response)).readinessDisplayScore)
    // ...and nothing built on the lost lookup is stored: no Activity row for yesterday, and no readiness for today.
    expect(rowOn(lost.rows, yesterday)?.activity_contributors ?? null).toBeNull()
    expect(rowOn(lost.rows, today)?.readiness_score ?? null).toBeNull()
    vi.restoreAllMocks()
    await reset(ids.full)
    expect((await pass(ids.full)).rows).toEqual(healthy.rows)
  }, 120_000)

  it('a read that keeps failing all day is reported once, stores nothing from any pass, and the live answer is still served', async () => {
    const { reportServerError } = await import('@/lib/observability')
    const first = await pass(ids.full)
    await reset(ids.full)
    for (let i = 0; i < 3; i++) {
      fail.method = 'getRecoveryContributors'; fail.nth = 1; fail.calls = 0
      const r = await pass(ids.full)
      expect(r.response.degraded).toEqual(['recovery contributors'])
      expect(r.response.readinessDisplayScore).not.toBeNull()
      expect(rowOn(r.rows, today)?.readiness_score ?? null).toBeNull()
    }
    const reports = vi.mocked(reportServerError).mock.calls.filter(c => (c[1] as { url?: string })?.url === 'readiness-score:lost-read')
    expect(reports).toHaveLength(1)
    expect(first.response.readinessDisplayScore).not.toBeNull()
  }, 120_000)

  it('two lost reads are one report, and the list is sorted', async () => {
    const { reportServerError } = await import('@/lib/observability')
    // Fail two different reads in one pass by wrapping the second through the real repository's spy.
    const { getRepository } = await import('@/lib/data')
    await getRepository()
    const real = fail.real as Record<string, (...a: unknown[]) => Promise<unknown>>
    vi.spyOn(real, 'getRecoveryContributors').mockRejectedValueOnce(new Error('x'))
    vi.spyOn(real, 'listDoseEvents').mockRejectedValueOnce(new Error('x'))
    const r = await pass(ids.full)
    expect(r.response.degraded).toEqual(['doses', 'recovery contributors'])
    const reports = vi.mocked(reportServerError).mock.calls.filter(c => (c[1] as { url?: string })?.url === 'readiness-score:lost-read')
    expect(reports).toHaveLength(1)
  }, 60_000)

  it('an old phone reads a marked answer through its own readiness schema', async () => {
    const healthy = (await pass(ids.full)).response
    await reset(ids.full)
    fail.method = 'getUserGoals'
    const marked = (await pass(ids.full)).response
    expect(marked.degraded).toEqual(['goals'])
    expect(await expectPhoneReadsMarked('readiness', JSON.parse(JSON.stringify(healthy)), JSON.parse(JSON.stringify(marked)))).toBe(true)
  }, 60_000)
})
