// #4546 item 3 — today's run prescription with a lost snapshot read, through the real routes over a real Postgres.
//
// A fitness-test read that failed gave age-based zones, and the first open of the day stored them in
// `prescribed_runs`; later opens reuse that row, so the day's saved targets stayed on the age formula.
// Only the named read is made to fail; the routes, the repository and the database are the real ones.
// Made-up account and numbers only. No model call is involved.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { failRead, healRead } from '@/lib/__tests__/helpers/fail-once-repo'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'

const authUser = { id: '' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const plan = vi.hoisted(() => ({ method: null as string | null, times: 0, hits: 0 }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const { wrapRepo } = await import('@/lib/__tests__/helpers/fail-once-repo')
  return {
    ...actual,
    getRepositoryAsync: async () => wrapRepo(await actual.getRepositoryAsync(), plan),
    getRepository: async () => wrapRepo(await actual.getRepository(), plan),
  }
})
// #4549: the heart-health card's two helpers can also THROW (not only lose a repository read), and the route
// must mark the answer when they do. A repository read cannot make them throw, so the card's own calls (and
// only those: the stack names `weekHeartHealth`) are made to reject while a test asks for it. The profile helper
// rejects once (the card's own call): `heartHealthDays` resolves a profile of its own when handed none.
const cardThrows = vi.hoisted(() => ({ profile: false, days: false }))
const fromTheCard = () => (new Error().stack ?? '').includes('weekHeartHealth')
vi.mock('@trainingai/shared/health/hr-profile', async importOriginal => {
  const actual = await importOriginal<typeof import('@trainingai/shared/health/hr-profile')>()
  return { ...actual, resolveHrProfile: (...a: Parameters<typeof actual.resolveHrProfile>) =>
    cardThrows.profile && fromTheCard() ? (cardThrows.profile = false, Promise.reject(new Error('profile helper threw'))) : actual.resolveHrProfile(...a) }
})
vi.mock('@/lib/health/heart-health-service', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/health/heart-health-service')>()
  return { ...actual, heartHealthDays: (...a: Parameters<typeof actual.heartHealthDays>) =>
    cardThrows.days && fromTheCard() ? Promise.reject(new Error('heart health helper threw')) : actual.heartHealthDays(...a) }
})
const errorLog = vi.hoisted(() => vi.fn())
vi.mock('@trainingai/shared/logger', async importOriginal => ({ ...(await importOriginal<object>()), errorLog }))

import { GET, POST } from '@/app/api/running-plan/route'
import { POST as OVERRIDE } from '@/app/api/running-plan/override/route'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const T = '00000000-0000-4000-8000-0000045463a1' // has a full Cooper test with a peak
const E = '00000000-0000-4000-8000-0000045463a2' // no tests at all
const N = '00000000-0000-4000-8000-0000045463a3' // no plan yet (POST create)
const RUN_COLS = `run_type, duration_min, distance_km, target_hr_low, target_hr_high, target_zone_ids, rationale, gate_action, status`

describe.skipIf(!canRun)('today\'s run with a lost snapshot read (#4546)', () => {
  let pool: import('pg').Pool
  const today = todayInTz(TZ)
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)
  const get = async () => { const r = await GET(); return { status: r.status, body: await r.json(), headers: r.headers } }
  const runs = async (u: string) => (await pool.query(`SELECT ${RUN_COLS} FROM prescribed_runs WHERE user_id = $1 ORDER BY date`, [u])).rows
  const clearRuns = (u: string) => pool.query(`DELETE FROM prescribed_runs WHERE user_id = $1`, [u])
  const post = (route: typeof POST | typeof OVERRIDE, body: object) => route(new Request('http://localhost/x', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }))

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    // About 35 years old, mid-year, so the age-based maximum does not move during a run.
    const dob = `${Number(today.slice(0, 4)) - 36}-${today.slice(5, 7) === '12' ? '06' : '12'}-15`
    for (const u of [T, E, N]) {
      await pool.query(`DELETE FROM users WHERE id = $1`, [u])
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone, date_of_birth, sex) VALUES ($1,$2,'x',$3,$4,'male')`, [u, `run-lost-read-${u}@example.com`, TZ, dob])
    }
    for (const u of [T, E]) {
      await pool.query(`INSERT INTO running_plans (user_id, goal_kind, framework_key, fitness_snapshot, is_active) VALUES ($1,'heart_health','polarized-80-20','{}'::jsonb,true)`, [u])
    }
    // A full 12-minute Cooper test whose peak is well above the age-based maximum.
    await pool.query(`INSERT INTO fitness_tests (user_id, date, test_type, duration_sec, distance_m, max_hr) VALUES ($1,$2,'cooper12',720,2400,205)`, [T, today])
  })

  afterAll(async () => {
    vi.useRealTimers()
    for (const u of [T, E, N]) await pool?.query(`DELETE FROM users WHERE id = $1`, [u])
  })

  beforeEach(() => { cardThrows.profile = false; cardThrows.days = false; healRead(plan); plan.hits = 0; errorLog.mockClear(); authUser.id = T })

  it('healthy: the peak from the Cooper test sets the targets, the row stores them, and the answer carries no degraded mark', async () => {
    await clearRuns(T)
    const { status, body } = await get()
    expect(status).toBe(200)
    expect('degraded' in body).toBe(false)
    expect(body.plan.fitnessSnapshot ?? {}).toBeDefined()
    expect(body.run).not.toBeNull()
    const stored = await runs(T)
    expect(stored).toHaveLength(1)
    expect(stored[0].target_hr_high).toBe(body.prescription.targets.hrHighBpm)
    expect(stored[0].target_hr_high).toBeLessThanOrEqual(205)
  })

  it('the fitness-test read lost on the first open: answered and marked, nothing stored; the next healthy open stores the targets a healthy first open would have', async () => {
    await clearRuns(T)
    const healthy = await get()
    const healthyRow = (await runs(T))[0]
    await clearRuns(T)

    failRead(plan, 'listFitnessTests')
    const lost = await get()
    expect(plan.hits).toBe(1)
    expect(lost.status).toBe(200)
    expect(lost.body.degraded).toBe(true)
    expect(lost.body.run).toBeNull()
    expect(lost.body.prescription).toBeTruthy()
    expect(lost.headers.get('Cache-Control')).toBe('private, no-store')
    expect(JSON.stringify(lost.body)).not.toMatch(/fitness test/i)
    expect(errorLog).toHaveBeenCalled()
    expect(await runs(T)).toEqual([])

    const next = await get()
    expect('degraded' in next.body).toBe(false)
    expect(next.body.prescription.targets).toEqual(healthy.body.prescription.targets)
    expect(await runs(T)).toEqual([healthyRow])
  })

  it('a day already stored is never touched by a lost read afterwards', async () => {
    await clearRuns(T)
    await get()
    const before = await runs(T)
    failRead(plan, 'listFitnessTests')
    const lost = await get()
    expect(lost.body.degraded).toBe(true)
    expect(lost.body.run).not.toBeNull()
    expect(await runs(T)).toEqual(before)
  })

  it('the sleep read lost is a lost read too: marked, not stored', async () => {
    await clearRuns(T)
    failRead(plan, 'listSleepSessions')
    const lost = await get()
    expect(lost.body.degraded).toBe(true)
    expect(await runs(T)).toEqual([])
  })

  it('the heart-health card\'s own profile read lost: the answer is marked, nothing stored changes', async () => {
    await clearRuns(T)
    await get()
    const before = await runs(T)
    // The snapshot and the plan inputs read the sleep first, the card's profile third: let two through.
    failRead(plan, 'listSleepSessions', 1, 2)
    const lost = await get()
    expect(plan.hits).toBe(1)
    expect(lost.body.degraded).toBe(true)
    expect(JSON.stringify(lost.body)).not.toMatch(/heart rate profile|sleep/i)
    expect(await runs(T)).toEqual(before)
    const next = await get()
    expect('degraded' in next.body).toBe(false)
  })

  it('a heart-rate read lost for a logged activity: the card is marked, the stored day is untouched', async () => {
    await clearRuns(T)
    await pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [T])
    await pool.query(
      `INSERT INTO activity_logs (user_id, date, activity_type, title, start_time, end_time, duration_min) VALUES ($1,$2,'walk','Walk','07:00:00','07:30:00',30)`,
      [T, today])
    try {
      await get()
      const before = await runs(T)
      failRead(plan, 'getHrForWindow')
      const lost = await get()
      expect(plan.hits).toBe(1)
      expect(lost.body.degraded).toBe(true)
      expect(await runs(T)).toEqual(before)
      expect('degraded' in (await get()).body).toBe(false)
    } finally {
      await pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [T])
    }
  })

  it('an account with no fitness tests at all is not a failed read: stored, no mark, no log', async () => {
    authUser.id = E
    await clearRuns(E)
    const { status, body } = await get()
    expect(status).toBe(200)
    expect('degraded' in body).toBe(false)
    expect(await runs(E)).toHaveLength(1)
    expect(errorLog).not.toHaveBeenCalled()
  })

  it('override with the read lost: a retryable 503 and nothing stored; healthy stores it', async () => {
    await clearRuns(T)
    failRead(plan, 'listFitnessTests')
    const lost = await post(OVERRIDE, { runType: 'easy', durationMin: 30 })
    expect(lost.status).toBe(503)
    expect(lost.headers.get('Cache-Control')).toBe('private, no-store')
    expect(Object.keys(await lost.json())).toEqual(['error'])
    expect(await runs(T)).toEqual([])
    const ok = await post(OVERRIDE, { runType: 'easy', durationMin: 30 })
    expect(ok.status).toBe(200)
    expect(await runs(T)).toHaveLength(1)
  })

  it('creating a plan, the second phase loses the last hard run\'s activity: the plan exists, no day row is stored, the answer is marked', async () => {
    authUser.id = N
    await pool.query(`DELETE FROM running_plans WHERE user_id = $1`, [N])
    await pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [N])
    const [{ id: oldPlan }] = (await pool.query(
      `INSERT INTO running_plans (user_id, goal_kind, framework_key, fitness_snapshot, is_active) VALUES ($1,'heart_health','polarized-80-20','{}'::jsonb,false) RETURNING id`, [N])).rows
    const [{ id: logId }] = (await pool.query(
      `INSERT INTO activity_logs (user_id, date, activity_type, title, start_time, end_time, duration_min) VALUES ($1,$2,'run','Tempo','06:00:00','06:40:00',40) RETURNING id`,
      [N, shiftDateStr(today, -1)])).rows
    await pool.query(
      `INSERT INTO prescribed_runs (user_id, plan_id, date, run_type, status, completed_as, activity_log_id) VALUES ($1,$2,$3,'tempo','completed','run',$4)`,
      [N, oldPlan, shiftDateStr(today, -1), logId])
    try {
      failRead(plan, 'getActivityLogById')
      const lost = await post(POST, { goalKind: 'heart_health' })
      expect(plan.hits).toBe(1) // the read was really made, in the second phase
      const body = await lost.json()
      expect(lost.status).toBe(200)
      expect(body.degraded).toBe(true)
      expect(body.run).toBeNull()
      expect((await pool.query(`SELECT 1 FROM prescribed_runs WHERE user_id = $1 AND plan_id <> $2`, [N, oldPlan])).rowCount).toBe(0)
      // The next healthy open of the day creates the day's row.
      const next = await get()
      expect('degraded' in next.body).toBe(false)
      expect((await pool.query(`SELECT 1 FROM prescribed_runs WHERE user_id = $1 AND plan_id <> $2`, [N, oldPlan])).rowCount).toBe(1)
    } finally {
      await pool.query(`DELETE FROM prescribed_runs WHERE user_id = $1`, [N])
      await pool.query(`DELETE FROM running_plans WHERE user_id = $1`, [N])
      await pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [N])
    }
  })

  it('creating a plan with the read lost: a retryable 503 and no plan saved; healthy saves it', async () => {
    authUser.id = N
    failRead(plan, 'listFitnessTests')
    const lost = await post(POST, { goalKind: 'heart_health' })
    expect(lost.status).toBe(503)
    expect((await pool.query(`SELECT 1 FROM running_plans WHERE user_id = $1`, [N])).rowCount).toBe(0)
    const ok = await post(POST, { goalKind: 'heart_health' })
    expect(ok.status).toBe(200)
    expect((await pool.query(`SELECT 1 FROM running_plans WHERE user_id = $1`, [N])).rowCount).toBe(1)
    expect(await runs(N)).toHaveLength(1)
  })
  // ── #4549: the guards the #4550 review found without a test of their own ──────────

  /** A finished tempo run yesterday, linked to its logged activity: the read the gate makes for the "last hard run". */
  const seedHardRun = async (u: string) => {
    const [{ id: planId }] = (await pool.query(`SELECT id FROM running_plans WHERE user_id = $1 AND is_active`, [u])).rows
    const [{ id: logId }] = (await pool.query(
      `INSERT INTO activity_logs (user_id, date, activity_type, title, start_time, end_time, duration_min) VALUES ($1,$2,'run','Tempo','06:00:00','06:40:00',40) RETURNING id`,
      [u, shiftDateStr(today, -1)])).rows
    await pool.query(
      `INSERT INTO prescribed_runs (user_id, plan_id, date, run_type, status, completed_as, activity_log_id) VALUES ($1,$2,$3,'tempo','completed','run',$4)`,
      [u, planId, shiftDateStr(today, -1), logId])
  }
  const clearHardRun = async (u: string) => {
    await pool.query(`DELETE FROM prescribed_runs WHERE user_id = $1`, [u])
    await pool.query(`DELETE FROM activity_logs WHERE user_id = $1`, [u])
  }

  it('GET: the last hard run\'s activity lost: answered and marked, today\'s row is not stored; the next healthy open stores it', async () => {
    await clearHardRun(T)
    await seedHardRun(T)
    try {
      const before = await runs(T)
      failRead(plan, 'getActivityLogById')
      const lost = await get()
      expect(plan.hits).toBe(1) // the read was really made
      expect(lost.status).toBe(200)
      expect(lost.body.degraded).toBe(true)
      expect(lost.body.run).toBeNull()
      expect(await runs(T)).toEqual(before) // only yesterday's finished run; nothing for today
      const next = await get()
      expect('degraded' in next.body).toBe(false)
      expect((await runs(T)).length).toBe(before.length + 1)
    } finally { await clearHardRun(T) }
  })

  it('override: the last hard run\'s activity lost: a retryable 503 and nothing stored; healthy stores the pick', async () => {
    await clearHardRun(T)
    await seedHardRun(T)
    try {
      const before = await runs(T)
      failRead(plan, 'getActivityLogById')
      const lost = await post(OVERRIDE, { runType: 'easy', durationMin: 30 })
      expect(plan.hits).toBe(1)
      expect(lost.status).toBe(503)
      expect(Object.keys(await lost.json())).toEqual(['error'])
      expect(await runs(T)).toEqual(before)
      expect((await post(OVERRIDE, { runType: 'easy', durationMin: 30 })).status).toBe(200)
      expect((await runs(T)).length).toBe(before.length + 1)
    } finally { await clearHardRun(T) }
  })

  it('GET: the card\'s heart-rate profile helper throwing marks the answer and leaves the stored day alone', async () => {
    await clearRuns(T)
    await get()
    const before = await runs(T)
    cardThrows.profile = true // consumed by the card's own call
    const lost = await get()
    expect(lost.status).toBe(200)
    expect(lost.body.degraded).toBe(true)
    expect(lost.body.heartHealth.floorBpm).toBeNull() // the card paints without the profile's floor
    expect(JSON.stringify(lost.body)).not.toMatch(/profile helper threw/)
    expect(errorLog).toHaveBeenCalled()
    expect(await runs(T)).toEqual(before)
    cardThrows.profile = false
    expect('degraded' in (await get()).body).toBe(false)
  })

  it('GET: the card\'s heart-health helper throwing marks the answer, with an empty week and the stored day untouched', async () => {
    await clearRuns(T)
    await get()
    const before = await runs(T)
    cardThrows.days = true
    const lost = await get()
    expect(lost.status).toBe(200)
    expect(lost.body.degraded).toBe(true)
    expect(lost.body.heartHealth.days).toEqual([])
    expect(JSON.stringify(lost.body)).not.toMatch(/heart health helper threw/)
    expect(errorLog).toHaveBeenCalled()
    expect(await runs(T)).toEqual(before)
    cardThrows.days = false
    expect('degraded' in (await get()).body).toBe(false)
  })

  it('GET: the resting heart rate unread in the card\'s profile is a lost read: marked, the stored day untouched', async () => {
    await clearRuns(T)
    await get()
    const before = await runs(T)
    // Only the card's own profile read of the body metrics fails (the snapshot's and the plan's reads are not made from it),
    // so the profile reports its resting heart rate as `unavailable` and nothing else in the answer is marked.
    failRead(plan, 'listBodyMetrics', 1, 0, 'weekHeartHealth')
    const lost = await get()
    expect(plan.hits).toBe(1)
    expect(lost.body.degraded).toBe(true)
    expect(await runs(T)).toEqual(before)
    expect('degraded' in (await get()).body).toBe(false)
  })
})
