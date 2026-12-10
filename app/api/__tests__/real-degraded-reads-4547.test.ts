// #4547 — the routes that name a lost read, over a real Postgres. Nothing below the route is replaced
// except `auth`, the rate limit, the clock (held at local midday) and one wrapper on the repository that
// makes the reads named in `lost.methods` throw. Every other read is the real one, so a healthy answer
// is a real answer: it must carry no `degraded` key, and one lost read must be named and nothing more.
// A run-type-stats / walks lost read is the retryable 503. No model is called.
//
// Runs only against a real Postgres (DATABASE_URL), like its siblings. Made-up account and numbers.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { expectPhoneReadsMarked } from '@/lib/__tests__/helpers/phone-schemas'

const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-000000454711'
const PRESS = 'Real Route Press 4547'
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: TZ } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const lost = vi.hoisted(() => ({ methods: new Set<string>() }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const wrap = <R extends object>(repo: R): R => new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => lost.methods.has(String(name))
        ? Promise.reject(new Error('connection terminated unexpectedly'))
        : (value as (...a: unknown[]) => unknown).apply(target, args)
    },
  })
  return { ...actual, getRepositoryAsync: async () => wrap(await actual.getRepositoryAsync()), getRepository: async () => wrap(await actual.getRepository()) }
})

const canRun = !!process.env.DATABASE_URL

describe.skipIf(!canRun)('routes that name a lost read, real database (#4547)', () => {
  let pool: import('pg').Pool
  const today = todayInTz(TZ)
  const yesterday = shiftDateStr(today, -1)
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)
  const get = async (path: string, mod: Promise<{ GET: (r: never) => Promise<Response> }>) =>
    (await mod).GET(new NextRequest(`http://t${path}`) as never)
  const body = async (res: Response) => await res.json() as Record<string, unknown>

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`DELETE FROM progression_styles WHERE user_id = $1`, [U])
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone, steps_goal, height_cm, sex) VALUES ($1,$2,'x',$3,12000,180,'male')`,
      [U, 'real-degraded-4547@example.com', TZ])
    await pool.query(`INSERT INTO body_metrics (user_id, date, steps) VALUES ($1,$2,4000)`, [U, today])
    // A treadmill walk today (6,000 steps) and a run yesterday: the figures a lost read would lower.
    await pool.query(
      `INSERT INTO activity_logs (user_id, date, activity_type, title, duration_min, steps) VALUES ($1,$2,'treadmill','Treadmill walk',40,6000)`, [U, today])
    await pool.query(
      `INSERT INTO activity_logs (user_id, date, activity_type, title, duration_min, distance_km, avg_pace_sec_per_km) VALUES ($1,$2,'run','Easy run',30,5,330)`, [U, yesterday])
    // A program whose one lift has only a typed starting 1RM: its bar exists only if that read lands.
    const style = (await pool.query(`INSERT INTO progression_styles (user_id, name) VALUES ($1,'Real Route Style') RETURNING id`, [U])).rows[0].id
    await pool.query(`INSERT INTO style_sets (style_id, set_number, pct, reps, rest_sec, use_for_1rm) VALUES ($1,1,80,8,90,true)`, [style])
    const program = (await pool.query(`INSERT INTO programs (user_id, name, phase_mode, is_active) VALUES ($1,'Real route','manual',true) RETURNING id`, [U])).rows[0].id
    const session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Push',0) RETURNING id`, [program])).rows[0].id
    await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role, style_id) VALUES ($1,$2,0,'primary',$3)`, [session, PRESS, style])
    await pool.query(`INSERT INTO exercise_estimates (user_id, exercise_name, estimated_1rm) VALUES ($1,$2,100)`, [U, PRESS])
  })
  afterAll(async () => {
    vi.useRealTimers()
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U]) // cascades every row seeded above
  })
  beforeEach(() => { lost.methods = new Set() })

  describe('the Activity week card and trends', () => {
    const week = () => get('/api/cardio-week', import('@/app/api/cardio-week/route') as never)
    const trends = () => get('/api/cardio-trends', import('@/app/api/cardio-trends/route') as never)
    it('healthy: real numbers, no degraded key, no-store', async () => {
      const res = await week()
      const b = await body(res)
      expect('degraded' in b).toBe(false)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(b.steps).toMatchObject({ today: 10000, todayGoal: 12000 })
      expect('degraded' in await body(await trends())).toBe(false)
    })
    it('lost reads are named, steps and goal as lower figures, the rest of the answer kept; the phone reads it as before', async () => {
      const healthy = await body(await week())
      lost.methods = new Set(['listActivityLogs', 'getUserGoals'])
      const b = await body(await week())
      expect(b.degraded).toEqual(['goals', 'treadmill steps'])
      expect(b.steps).toMatchObject({ today: 4000 })
      expect((b.steps as { todayGoal: number }).todayGoal).toBeLessThan(12000) // the default, not the typed goal
      expect(await expectPhoneReadsMarked('cardio-week', healthy, b)).toBe(true)
      const healthyTrends = await body(await trends())
      lost.methods = new Set(['listActivityLogs'])
      const t = await body(await trends())
      expect(t.degraded).toEqual(['runs'])
      await expectPhoneReadsMarked('cardio-trends', healthyTrends, t)
    })
  })

  describe('the treadmill-steps routes', () => {
    const dayWindow = () => get(`/api/day-review/week-window?date=${today}`, import('@/app/api/day-review/week-window/route') as never)
    const healthTrends = () => get('/api/health/trends', import('@/app/api/health/trends/route') as never)
    for (const [label, call, rows] of [['day-review/week-window', dayWindow, 'days'], ['health/trends', healthTrends, 'trends']] as const) {
      it(`${label}: healthy counts the treadmill and has no degraded key; a lost read is named`, async () => {
        const healthy = await body(await call())
        expect('degraded' in healthy).toBe(false)
        const last = (b: Record<string, unknown>) => (b[rows] as { steps: number }[]).at(-1)!.steps
        expect(last(healthy)).toBe(10000)
        lost.methods = new Set(['listActivityLogs'])
        const b = await body(await call())
        expect(b.degraded).toEqual(['treadmill steps'])
        expect(last(b)).toBe(4000)
      })
    }
  })

  describe('the workout card and the next session', () => {
    const card = () => get('/api/next-session/prescription', import('@/app/api/next-session/prescription/route') as never)
    const screen = () => get('/api/workout-data?tab=all', import('@/app/api/workout-data/route') as never)
    it('healthy: the typed estimate gives the bar, no degraded key', async () => {
      const b = await body(await card())
      expect('degraded' in b).toBe(false)
      expect((b.exercises as { sets: { weightKg: number }[] }[])[0].sets[0].weightKg).toBe(80)
      expect('degraded' in await body(await screen())).toBe(false)
    })
    it('a lost estimates read is named on both, and the session is still there', async () => {
      lost.methods = new Set(['getExerciseEstimates'])
      const b = await body(await card())
      expect(b.degraded).toEqual(['starting estimates'])
      expect(b.sessionName).toBe('Push')
      expect((await body(await screen())).degraded).toEqual(['starting estimates'])
    })
  })

  describe('the smaller routes', () => {
    const bests = () => get('/api/running-bests', import('@/app/api/running-bests/route') as never)
    const typeStats = () => get('/api/running-plan/run-type-stats', import('@/app/api/running-plan/run-type-stats/route') as never)
    const walks = () => get(`/api/activity-detection/walks?date=${today}`, import('@/app/api/activity-detection/walks/route') as never)
    it('running-bests: the run is counted when healthy; a lost read is named, not "no runs" unmarked', async () => {
      const healthy = await body(await bests())
      expect(healthy.totalRuns).toBe(1)
      expect('degraded' in healthy).toBe(false)
      lost.methods = new Set(['listActivityLogs'])
      const b = await body(await bests())
      expect(b.totalRuns).toBe(0)
      expect(b.degraded).toEqual(['runs'])
    })
    it('run-type-stats: healthy is the stats record; a lost read is a retryable 503 with no-store', async () => {
      const ok = await typeStats()
      expect(ok.status).toBe(200)
      expect('degraded' in await body(ok)).toBe(false)
      lost.methods = new Set(['listActivityLogs'])
      const res = await typeStats()
      expect(res.status).toBe(503)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(res.headers.get('Retry-After')).toBe('5')
    })
    it('walks: healthy answers the day; a lost source-workout read is a retryable 503', async () => {
      const ok = await walks()
      expect(ok.status).toBe(200)
      lost.methods = new Set(['getSourceActivitySessions'])
      const res = await walks()
      expect(res.status).toBe(503)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    })
    it('day-log: healthy has no degraded key; a lost sleep read is named', async () => {
      const day = () => get(`/api/day-log?date=${yesterday}`, import('@/app/api/day-log/route') as never)
      expect('degraded' in await body(await day())).toBe(false)
      lost.methods = new Set(['listSleepSessions'])
      expect((await body(await day())).degraded).toEqual(['sleep'])
    })
  })
})
