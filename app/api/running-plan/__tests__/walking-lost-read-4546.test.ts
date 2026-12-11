// #4546 fix round 1 — the walking branch of GET /api/running-plan carries the same `degraded` mark as the
// run branch when a read the week depends on was lost, so the phone and the web cache do not keep it.
// Real route, real Postgres; only the named read fails. Made-up account and numbers. No model call.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { fromZonedTime } from 'date-fns-tz'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const authUser = { id: '' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const plan = vi.hoisted(() => ({ method: null as string | null, times: 0, hits: 0, skip: 0 }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const { wrapRepo } = await import('@/lib/__tests__/helpers/fail-once-repo')
  return {
    ...actual,
    getRepositoryAsync: async () => wrapRepo(await actual.getRepositoryAsync(), plan),
    getRepository: async () => wrapRepo(await actual.getRepository(), plan),
  }
})
vi.mock('@/lib/observability', async importOriginal => ({ ...(await importOriginal<object>()), reportServerError: vi.fn() }))

import { GET } from '../route'
import { resetWalkingWithheldReports } from '@/lib/health/walking-plan-service'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = '2026-12-16' // a Wednesday
const WEEK = '2026-12-14'
const REST_DAY = '2026-12-14'
const U = '00000000-0000-4000-8000-0000045465a1'
const PLAN_U = '00000000-0000-4000-8000-0000045465b1'

describe.skipIf(!canRun)('walking running-plan answer with a lost read (#4546)', () => {
  let pool: import('pg').Pool
  const get = async () => { const r = await GET(); return { status: r.status, body: await r.json() } }
  const restView = (body: { walking: { week: { days: { date: string; excluded: string | null }[] } } }) =>
    body.walking.week.days.find(d => d.date === REST_DAY)!.excluded

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: fromZonedTime(`${TODAY}T12:00:00`, TZ) })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    authUser.id = U
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, steps_goal) VALUES ($1,$2,'x',$3,8000)`, [U, `walk-answer-4546-${U}@example.com`, TZ])
    await pool.query(
      `INSERT INTO running_plans (id, user_id, goal_kind, framework_key, fitness_snapshot, is_active, created_at, updated_at)
       VALUES ($1,$2,'walking','walking-heart-health','{}'::jsonb,true,$3,$3)`,
      [PLAN_U, U, fromZonedTime(`${WEEK}T06:00:00`, TZ)])
    await pool.query(`INSERT INTO body_metrics (user_id, date, steps) VALUES ($1,$2,9000), ($1,$3,1000)`, [U, shiftDateStr(WEEK, 1), REST_DAY])
    await pool.query(`INSERT INTO rest_days (user_id, date) VALUES ($1,$2)`, [U, REST_DAY])
  })

  afterAll(async () => {
    vi.useRealTimers()
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
  })

  beforeEach(async () => {
    healRead(plan); plan.hits = 0
    resetWalkingWithheldReports()
    await pool.query(`DELETE FROM prescribed_runs WHERE user_id = $1`, [U])
    await pool.query(`UPDATE running_plans SET fitness_snapshot = '{}'::jsonb WHERE id = $1`, [PLAN_U])
  })

  it('healthy: the rest day is left out and the answer is not marked', async () => {
    const { status, body } = await get()
    expect(status).toBe(200)
    expect(restView(body)).toBe('rest')
    expect(body.degraded).toBeUndefined()
  })

  it('the rest-day read lost: the answer is marked degraded, and is not kept', async () => {
    failRead(plan, 'listRestDays')
    const { status, body } = await get()
    expect(status).toBe(200)
    expect(plan.hits).toBe(1)
    expect(body.degraded).toBe(true)
    expect(JSON.stringify(body)).not.toMatch(/rest days|listRestDays/)
    // Nothing was stored from the short read.
    expect((await pool.query(`SELECT count(*)::int AS n FROM prescribed_runs WHERE user_id = $1`, [U])).rows[0].n).toBe(0)
    // The next healthy answer is whole and unmarked.
    const next = await get()
    expect(restView(next.body)).toBe('rest')
    expect(next.body.degraded).toBeUndefined()
  })
})
