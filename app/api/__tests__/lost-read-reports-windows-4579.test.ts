// #4579, review round 1 — three routes named a lost read on their answer but never reported it: the week
// window, the month window and the health trends summary called `reads.lost(name)` without the error they
// had caught, and a loss is only reported when the error comes with it. Over a real Postgres: each lost
// read leaves exactly one `error_events` row for the person and day, and a healthy request leaves none.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { shiftDateStr, todayInTz, weekStartForDay } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
// The id carries the process id, so a second copy of this file running beside it never shares rows.
const U = `00000000-0000-4000-8${String(process.pid % 1000).padStart(3, '0')}-0000045796a1`

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: TZ } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const plan = vi.hoisted(() => ({ method: null as string | null, times: 0, hits: 0, skip: 0, within: null as string | null }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const { wrapRepo } = await import('@/lib/__tests__/helpers/fail-once-repo')
  return { ...actual, getRepository: async () => wrapRepo(await actual.getRepository(), plan), getRepositoryAsync: async () => wrapRepo(await actual.getRepositoryAsync(), plan) }
})

describe.skipIf(!canRun)('the window routes report the read they name as lost, real database (#4579)', () => {
  let pool: import('pg').Pool
  const today = todayInTz(TZ)
  // Held at local midday, and the session below is timed from it: timed from the database's clock, a run in the
  // first hour after local midnight put the session on yesterday and the digest had no day to summarise.
  holdClockAtMiddayOf(today, TZ)
  const reports = async () => {
    const { flushPendingReports } = await import('@/lib/observability')
    await flushPendingReports()
    return (await pool.query(`SELECT message, url FROM error_events WHERE user_id = $1 ORDER BY id`, [U])).rows as { message: string; url: string }[]
  }
  const ROUTES: Record<string, () => Promise<Response>> = {
    'week-window': async () => (await import('../day-review/week-window/route')).GET(new Request(`http://t/api/day-review/week-window?date=${today}`)),
    'month-window': async () => (await import('../weekly-review/month-window/route')).GET(new Request(`http://t/api/weekly-review/month-window?weekStart=${weekStartForDay(today)}`)),
    'health-trends': async () => (await import('../health/trends/route')).GET(),
  }
  const call = async (route: string) => {
    const res = await ROUTES[route]()
    expect(res.status, route).toBe(200)
    return await res.json() as { degraded?: string[] }
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, steps_goal) VALUES ($1,$2,'x',$3,9000)`, [U, `windows-4579-${U}@example.com`, TZ])
    await pool.query(`INSERT INTO body_metrics (user_id, date, steps, weight_kg) VALUES ($1,$2,4100,80)`, [U, today])
    await pool.query(`INSERT INTO activity_logs (user_id, date, activity_type, title, duration_min, steps) VALUES ($1,$2,'treadmill','Made up walk',30,5200)`, [U, today])
    // For the two routes below: a finished session today, so the digest has a day to summarise, and a
    // past day with steps, which is the only day the insight reads the treadmill steps for.
    const id = (await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1,'Made up session', $2, $3) RETURNING id`,
      [U, new Date(Date.now() - 50 * 60_000), new Date(Date.now() - 10 * 60_000)])).rows[0].id as string
    await pool.query(`INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at) VALUES ($1,'Made up press', $2)`, [id, new Date(Date.now() - 40 * 60_000)])
    await pool.query(`INSERT INTO body_metrics (user_id, date, steps, weight_kg) VALUES ($1,$2,7300,80)`, [U, shiftDateStr(today, -1)])
  })
  afterAll(async () => {
    await pool?.query(`DELETE FROM error_events WHERE user_id = $1`, [U])
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
  })
  beforeEach(async () => {
    healRead(plan as never); plan.hits = 0
    const { resetLostReadReports } = await import('@/lib/lost-read-report')
    resetLostReadReports()
    await pool.query(`DELETE FROM error_events WHERE user_id = $1`, [U])
  })

  it('healthy: no route is marked and nothing is reported', async () => {
    for (const route of Object.keys(ROUTES)) expect('degraded' in (await call(route)), route).toBe(false)
    expect(await reports()).toEqual([])
  })

  for (const [route, method, name] of [
    ['week-window', 'listActivityLogs', 'treadmill steps'],
    ['month-window', 'listActivityLogs', 'treadmill steps'],
    ['health-trends', 'listActivityLogs', 'treadmill steps'],
    ['health-trends', 'listFoodLogsSummary', 'food'],
  ] as const) {
    it(`${route}: ${name} lost on two requests is named both times and reported once`, async () => {
      failRead(plan, method, Infinity)
      const first = await call(route)
      const second = await call(route)
      expect(plan.hits).toBeGreaterThanOrEqual(2)
      expect(first.degraded).toContain(name)
      expect(second.degraded).toEqual(first.degraded)
      const rows = (await reports()).filter(r => r.url === `${route}:lost-read`)
      expect(rows.map(r => r.message)).toEqual([`read lost: ${name} (Error: connection terminated unexpectedly)`])
      // No figure of the person's is in the row.
      expect(JSON.stringify(rows)).not.toMatch(/4100|5200|9000/)
    })
  }

  // Round 2: the same loss on the two other routes that name it. Their answers have their own shapes
  // (the digest answers to a POST; the insight marks with a boolean), so they are driven on their own.
  it('daily-digest: treadmill steps lost on two requests is named both times and reported once', async () => {
    const digest = async () => {
      const res = await (await import('../daily-digest/route')).POST(new Request('http://localhost/api/daily-digest', { method: 'POST' }))
      expect(res.status).toBe(200)
      return await res.json() as { degraded?: string[] }
    }
    expect('degraded' in (await digest())).toBe(false)
    expect(await reports()).toEqual([])
    failRead(plan, 'listActivityLogs', Infinity)
    const first = await digest()
    const second = await digest()
    expect(first.degraded).toContain('treadmill steps')
    expect(second.degraded).toEqual(first.degraded)
    const rows = (await reports()).filter(r => r.url === 'daily-digest:lost-read')
    expect(rows.map(r => r.message)).toEqual(['read lost: treadmill steps (Error: connection terminated unexpectedly)'])
    expect(JSON.stringify(rows)).not.toMatch(/4100|5200|7300|9000/)
  })

  it('health-insight: treadmill steps lost for a past day is marked both times and reported once', async () => {
    const insight = async () => {
      const res = await (await import('../ai/health-insight/route')).POST(new Request('http://localhost/api/ai/health-insight', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ section: 'activity', date: shiftDateStr(today, -1) }),
      }))
      expect(res.status).toBe(200)
      return await res.json() as { insight: string; degraded?: boolean }
    }
    expect('degraded' in (await insight())).toBe(false)
    expect(await reports()).toEqual([])
    failRead(plan, 'listActivityLogs', Infinity)
    const first = await insight()
    const second = await insight()
    expect(first.degraded).toBe(true)
    expect(second).toEqual(first)
    const rows = (await reports()).filter(r => r.url === 'health-insight:lost-read')
    expect(rows.map(r => r.message)).toEqual(['read lost: treadmill steps (Error: connection terminated unexpectedly)'])
    expect(JSON.stringify(rows)).not.toMatch(/4100|5200|7300|9000/)
  })
})
