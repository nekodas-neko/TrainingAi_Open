// #4579 — over a real Postgres: three cardio-week requests with the zone-minutes read failing each time
// answered 200, marked, and left `error_events` untouched. Now they leave exactly one row for the person and
// day, with no figure in it, and the answer served is what `main` served for the same failure
// (`lost-read-report-4579.expected.json`). A healthy request is the same answer with no `degraded` key and no row.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
// The id carries the process id, so a second copy of this file running beside it (another run, another worker) never shares rows.
const U = `00000000-0000-4000-8${String(process.pid % 1000).padStart(3, '0')}-0000045794a1`
const GOLDEN = new URL('./lost-read-report-4579.expected.json', import.meta.url).pathname
const capturing = !!process.env.CAPTURE_4579_GOLDEN
const NOW = new Date('2026-12-10T02:00:00.000Z') // 12:00 local
const TODAY = '2026-12-10'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: TZ } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const plan = vi.hoisted(() => ({ method: null as string | null, times: 0, hits: 0, skip: 0, within: null as string | null }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const { wrapRepo } = await import('@/lib/__tests__/helpers/fail-once-repo')
  return { ...actual, getRepository: async () => wrapRepo(await actual.getRepository(), plan), getRepositoryAsync: async () => wrapRepo(await actual.getRepositoryAsync(), plan) }
})

describe.skipIf(!canRun)('a lost cardio-week read is reported once, real database (#4579)', () => {
  let pool: import('pg').Pool
  const captured: Record<string, unknown> = {}
  const golden = () => {
    const g = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Record<string, unknown>
    expect(Object.keys(g).length, 'the golden is empty: re-capture it on main').toBeGreaterThanOrEqual(2)
    return g
  }

  const week = async () => {
    const { GET } = await import('../route')
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json() as Record<string, unknown>
    const { flushPendingReports } = await import('@/lib/observability')
    await flushPendingReports()
    return body
  }
  const reports = async () => (await pool.query(`SELECT message, url, source FROM error_events WHERE user_id = $1 ORDER BY id`, [U])).rows

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, steps_goal) VALUES ($1,$2,'x',$3,12000)`, [U, `cw-4579-${U}@example.com`, TZ])
    await pool.query(`INSERT INTO body_metrics (user_id, date, steps, resting_heart_rate, weight_kg) VALUES ($1,$2,4000,55,80)`, [U, TODAY])
    await pool.query(`INSERT INTO activity_logs (user_id, date, activity_type, title, duration_min, steps) VALUES ($1,$2,'treadmill','Made up walk',40,6000)`, [U, TODAY])
    await pool.query(`DELETE FROM error_events WHERE user_id = $1`, [U])
  })
  afterAll(async () => {
    vi.useRealTimers()
    if (process.env.CAPTURE_4579_GOLDEN) writeFileSync(process.env.CAPTURE_4579_GOLDEN, JSON.stringify(captured, null, 2) + '\n')
    await pool?.query(`DELETE FROM error_events WHERE user_id = $1`, [U])
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
  })
  beforeEach(async () => {
    healRead(plan as never); plan.hits = 0
    vi.setSystemTime(NOW)
    const { resetLostReadReports } = await import('@/lib/lost-read-report')
    resetLostReadReports()
    await pool.query(`DELETE FROM error_events WHERE user_id = $1`, [U])
  })

  it('healthy: the answer main gave, no degraded key, no report', async () => {
    const body = await week()
    expect('degraded' in body).toBe(false)
    expect(await reports()).toHaveLength(0)
    captured.healthy = body
    if (!capturing) expect(body).toEqual(golden().healthy)
  })

  it('zone minutes lost on three requests: the same marked answer every time, one report for the day', async () => {
    failRead(plan, 'getZoneMinutesRange', Infinity)
    const answers = [await week(), await week(), await week()]
    expect(plan.hits).toBe(3)
    const { degraded, ...rest } = answers[0]
    captured.lost = rest
    if (!capturing) {
      expect(degraded).toEqual(['zone minutes'])
      expect(rest).toEqual(golden().lost)
    }
    for (const a of answers) expect(a).toEqual(answers[0])
    if (capturing) return
    const rows = await reports()
    expect(rows).toHaveLength(1)
    expect(rows[0].url).toBe('cardio-week:lost-read')
    expect(rows[0].message).toBe('read lost: zone minutes (Error: connection terminated unexpectedly)')
    // No figure of the person's is in the row.
    expect(JSON.stringify(rows)).not.toMatch(/4000|6000|12000|\b55\b|\b80\b/)
  })

  it('the next local day is reported again, and a second lost read is its own row', async () => {
    if (capturing) return
    failRead(plan, 'getZoneMinutesRange', Infinity)
    await week()
    vi.setSystemTime(new Date('2026-12-11T02:00:00.000Z'))
    await week()
    expect(await reports()).toHaveLength(2)
    failRead(plan, 'getUserGoals', Infinity)
    await week()
    expect((await reports()).map(r => r.message).sort()).toEqual([
      'read lost: goals (Error: connection terminated unexpectedly)',
      'read lost: zone minutes (Error: connection terminated unexpectedly)',
      'read lost: zone minutes (Error: connection terminated unexpectedly)',
    ])
  })

  it('a report that cannot be stored never breaks the answer and leaves no unhandled rejection', async () => {
    if (capturing) return
    const unhandled: unknown[] = []
    const onUnhandled = (e: unknown) => { unhandled.push(e) }
    process.on('unhandledRejection', onUnhandled)
    const { getRepositoryAsync } = await import('@/lib/data')
    const repo = await getRepositoryAsync()
    const spy = vi.spyOn(repo, 'insertErrorEvent').mockRejectedValue(new Error('insert failed'))
    try {
      failRead(plan, 'getZoneMinutesRange', Infinity)
      const body = await week()
      expect(body.degraded).toEqual(['zone minutes'])
      await new Promise(r => setTimeout(r, 50))
      expect(unhandled).toEqual([])
    } finally {
      spy.mockRestore()
      process.off('unhandledRejection', onUnhandled)
    }
  })
})
