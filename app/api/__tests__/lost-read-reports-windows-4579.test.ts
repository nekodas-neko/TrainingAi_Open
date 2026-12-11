// #4579, review round 1 — three routes named a lost read on their answer but never reported it: the week
// window, the month window and the health trends summary called `reads.lost(name)` without the error they
// had caught, and a loss is only reported when the error comes with it. Over a real Postgres: each lost
// read leaves exactly one `error_events` row for the person and day, and a healthy request leaves none.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'
import { todayInTz, weekStartForDay } from '@trainingai/shared/date-utils'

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
})
