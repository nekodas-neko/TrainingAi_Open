// #4548 (left by #4551) — the Activity insight for a past day added treadmill steps to the device's
// count, and when that read failed it was caught and answered with no logs: the day's steps came out
// lower by exactly those steps and were stated as the day's count.
//
// Real route over a real Postgres (DATABASE_URL), made-up account, clock held at local midday. One read
// fails once. The lost pass states no step count at all, says so, and is marked `degraded: true` (the
// shape the phone's `HealthInsight` and the web card both read: a degraded answer is shown and not
// kept). The healthy text is what main answered (`lost-treadmill-read-4548.expected.json`).
// No model: this route has made no AI call since RV-201.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-0000045483a1'
const GOLDEN = new URL('./lost-treadmill-read-4548.expected.json', import.meta.url).pathname
const NOW = new Date('2026-09-16T02:00:00.000Z') // 12:00 local
const DAY = '2026-09-15'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: 'Australia/Brisbane' } }) }))
const plan = vi.hoisted(() => ({ method: null as string | null, times: 0, hits: 0, skip: 0, within: null as string | null }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const { wrapRepo } = await import('@/lib/__tests__/helpers/fail-once-repo')
  return { ...actual, getRepository: async () => wrapRepo(await actual.getRepository(), plan), getRepositoryAsync: async () => wrapRepo(await actual.getRepositoryAsync(), plan) }
})

describe.skipIf(!canRun)('the Activity insight does not state steps built on a lost treadmill read (#4548)', () => {
  let pool: import('pg').Pool

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `insight-4548-${U}@example.com`, TZ])
    await pool.query(`INSERT INTO body_metrics (user_id, date, resting_heart_rate, weight_kg, steps, active_calories) VALUES ($1,$2,55,80,6000,300)`, [U, DAY])
    await pool.query(`INSERT INTO oura_daily_derived (user_id, day, activity_score) VALUES ($1,$2,64)`, [U, DAY])
    await pool.query(`INSERT INTO activity_logs (user_id, date, activity_type, title, steps) VALUES ($1,$2,'treadmill','Made up treadmill',3500)`, [U, DAY])
  })
  afterAll(async () => {
    vi.useRealTimers()
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
  })
  beforeEach(() => { healRead(plan as never); plan.hits = 0 })

  const insight = async (date = DAY) => {
    const { POST } = await import('../route')
    const res = await POST(new Request('http://localhost/api/ai/health-insight', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ section: 'activity', date }),
    }))
    expect(res.status).toBe(200)
    return await res.json() as { insight: string; degraded?: boolean }
  }

  it('healthy: the text main answered, with the treadmill steps added, and no degraded key', async () => {
    const body = await insight()
    expect(Object.keys(body)).toEqual(['insight'])
    expect(body.insight).toContain('9500 (goal')
    // To re-capture on `main`: set CAPTURE_4548_GOLDEN to a temp path and copy the file over the .expected.json.
    if (process.env.CAPTURE_4548_GOLDEN) writeFileSync(process.env.CAPTURE_4548_GOLDEN, JSON.stringify(body, null, 2) + '\n')
    else expect(JSON.stringify(body, null, 2)).toBe(readFileSync(GOLDEN, 'utf8').trimEnd())
  })

  it('treadmill read lost once: no step figure is stated, the answer says so and is marked degraded', async () => {
    failRead(plan, 'listActivityLogs', 1, 0)
    const body = await insight()
    expect(plan.hits).toBe(1)
    expect(body.degraded).toBe(true)
    expect(body.insight).not.toMatch(/\b6000\b/)       // the device's count alone is the lower figure
    expect(body.insight).toContain('Steps: could not be read just now')
    expect(body.insight).not.toMatch(/No reading was recorded[^.]*Steps/)
    // The next clean read is the healthy answer again.
    healRead(plan as never)
    const next = await insight()
    expect('degraded' in next).toBe(false)
    expect(next.insight).toContain('9500 (goal')
  })

  it('a day with no treadmill logs at all is never marked', async () => {
    await pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [U])
    const body = await insight()
    expect('degraded' in body).toBe(false)
    expect(body.insight).toContain('6000 (goal')
    await pool.query(`INSERT INTO activity_logs (user_id, date, activity_type, title, steps) VALUES ($1,$2,'treadmill','Made up treadmill',3500)`, [U, DAY])
  })
})
