// #4579 — the Activity insight quoted the default step goal (and a score built on it) when its goals read
// failed, with no `degraded` key, and the phone kept that text for six hours. Now a lost goals read (the
// route's own, or the readiness payload's for today) marks the answer `degraded: true`, the one shape the
// phone's `HealthInsight` and the web card already decline to save.
//
// Real route over a real Postgres (DATABASE_URL), made-up account, clock held at local midday. No model:
// this route has made no AI call since RV-201. The golden is what `main` answered for the same healthy
// and lost passes (`lost-goals-read-4579.expected.json`): a lost read serves the same text as before, and a
// healthy read serves the same answer with no `degraded` key and writes the same rows.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'
import { phoneParse } from '@/lib/__tests__/helpers/phone-schemas'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
// The id carries the process id, so a second copy of this file running beside it (another run, another worker) never shares rows.
const U = `00000000-0000-4000-8${String(process.pid % 1000).padStart(3, '0')}-0000045793a1`
const GOLDEN = new URL('./lost-goals-read-4579.expected.json', import.meta.url).pathname
const NOW = new Date('2026-09-16T02:00:00.000Z') // 12:00 local
const TODAY = '2026-09-16'
const PAST = '2026-09-15'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: 'Australia/Brisbane' } }) }))
const plan = vi.hoisted(() => ({ method: null as string | null, times: 0, hits: 0, skip: 0, within: null as string | null }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const { wrapRepo } = await import('@/lib/__tests__/helpers/fail-once-repo')
  return { ...actual, getRepository: async () => wrapRepo(await actual.getRepository(), plan), getRepositoryAsync: async () => wrapRepo(await actual.getRepositoryAsync(), plan) }
})

type Body = { insight: string; degraded?: boolean }

describe.skipIf(!canRun)('the Activity insight is marked when a goals read was lost (#4579)', () => {
  let pool: import('pg').Pool
  const captured: Record<string, unknown> = {}
  const golden = (): Record<string, { insight?: string; body?: Body; rows?: unknown }> => {
    const g = JSON.parse(readFileSync(GOLDEN, 'utf8'))
    expect(Object.keys(g).length, 'the golden is empty: re-capture it on main').toBeGreaterThanOrEqual(5)
    return g
  }
  // To re-capture on `main`: set CAPTURE_4579_GOLDEN to a temp path and copy the file over the .expected.json.
  const capturing = !!process.env.CAPTURE_4579_GOLDEN

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, steps_goal) VALUES ($1,$2,'x',$3,15000)`, [U, `insight-4579-${U}@example.com`, TZ])
    for (const [day, steps] of [[PAST, 9000], [TODAY, 4000]] as const) {
      await pool.query(`INSERT INTO body_metrics (user_id, date, resting_heart_rate, weight_kg, steps, active_calories) VALUES ($1,$2,55,80,$3,300)`, [U, day, steps])
    }
    await pool.query(`INSERT INTO oura_daily_derived (user_id, day, activity_score) VALUES ($1,$2,64)`, [U, PAST])
  })
  afterAll(async () => {
    vi.useRealTimers()
    if (process.env.CAPTURE_4579_GOLDEN) writeFileSync(process.env.CAPTURE_4579_GOLDEN, JSON.stringify(captured, null, 2) + '\n')
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
  })
  beforeEach(() => { healRead(plan as never); plan.hits = 0 })

  const insight = async (date: string, section = 'activity') => {
    const { POST } = await import('../route')
    const res = await POST(new Request('http://localhost/api/ai/health-insight', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ section, date }),
    }))
    expect(res.status).toBe(200)
    const body = await res.json() as Body
    // The payload's finalise of a finished day runs behind the answer; let it end so no pass reads another's.
    await new Promise(r => setTimeout(r, 400))
    return body
  }
  const rows = async () => (await pool.query(`SELECT day::text, activity_score FROM oura_daily_derived WHERE user_id = $1 AND day IN ('2026-09-15','2026-09-16') ORDER BY day`, [U])).rows

  it('healthy, a past day and today: the answer main gave, no degraded key, the same stored rows', async () => {
    const past = await insight(PAST)
    const today = await insight(TODAY)
    const stored = await rows()
    for (const b of [past, today]) expect(Object.keys(b)).toEqual(['insight'])
    expect(past.insight).toContain('(goal 15000)')
    expect(today.insight).toContain('(goal 15000)')
    captured.healthyPast = { body: past }
    captured.healthyToday = { body: today }
    captured.healthyRows = { rows: stored }
    if (!capturing) {
      const g = golden()
      expect(past).toEqual(g.healthyPast.body)
      expect(today).toEqual(g.healthyToday.body)
      expect(stored).toEqual(g.healthyRows.rows)
    }
  })

  it('goals read lost on a past day: the default goal is quoted as before, and the answer is marked', async () => {
    failRead(plan, 'getUserGoals', 1, 0, 'POST')
    const body = await insight(PAST)
    expect(plan.hits).toBe(1)
    expect(body.insight).not.toContain('(goal 15000)')
    captured.lostPast = { insight: body.insight }
    if (!capturing) {
      expect(body.insight).toBe(golden().lostPast.insight)
      expect(body.degraded).toBe(true)
    }
  })

  it("goals read lost in the route on today's answer: marked, same text", async () => {
    failRead(plan, 'getUserGoals', 1, 0, 'POST')
    const body = await insight(TODAY)
    expect(plan.hits).toBe(1)
    captured.lostTodayRoute = { insight: body.insight }
    if (!capturing) {
      expect(body.insight).toBe(golden().lostTodayRoute.insight)
      expect(body.degraded).toBe(true)
    }
  })

  it("goals read lost inside today's readiness payload: its degraded list marks the answer, same text", async () => {
    failRead(plan, 'getUserGoals', 1, 0, 'buildReadinessPayload') // only the payload's own read fails
    const body = await insight(TODAY)
    expect(plan.hits).toBe(1)
    captured.lostTodayPayload = { insight: body.insight }
    if (!capturing) {
      expect(body.insight).toBe(golden().lostTodayPayload.insight)
      expect(body.degraded).toBe(true)
    }
  })

  it('the sections that quote no goal are exact on a lost goals read, so they stay unmarked', async () => {
    for (const section of ['readiness', 'sleep', 'heart-rate']) {
      failRead(plan, 'getUserGoals', 1, 0, 'POST')
      const body = await insight(PAST, section)
      expect('degraded' in body).toBe(false)
    }
    captured.sections = { insight: 'unmarked' }
  })

  it("a marked answer is read by the phone's own schema as the unmarked one, and the phone does not save it", async () => {
    failRead(plan, 'getUserGoals', 1, 0, 'POST')
    const marked = await insight(PAST)
    const parsed = await phoneParse('health-insight', marked) as { insight: string; degraded?: boolean }
    expect(parsed.degraded).toBe(true)
    // HealthInsight.tsx: `if (!result.degraded) saveDraft(...)`: the phone saves only an unmarked answer.
    const healthy = await phoneParse('health-insight', await insight(PAST)) as { degraded?: boolean }
    expect(healthy.degraded).toBeUndefined()
    captured.phone = { insight: 'parsed' }
  })
})
