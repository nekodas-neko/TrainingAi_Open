// #4532. The 90-day energy-balance view through the real handler over a real Postgres: the repository,
// the shared estimate and coverage reads and the route are the real ones; the only wrapper makes one
// named repository read throw once. Runs only against a real Postgres (DATABASE_URL).
// Made-up account and numbers; every row is removed afterwards.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'

vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const authUser = { id: '' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))

// One repository read, by name, throws once; every other call goes straight to the real repository.
const failOnce = vi.hoisted(() => ({ method: null as string | null, hits: 0 }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const wrap = <R extends object>(repo: R): R => new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        if (failOnce.method === name) {
          failOnce.method = null
          failOnce.hits++
          return Promise.reject(new Error('connection terminated unexpectedly'))
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  })
  return { ...actual, getRepository: async () => wrap(await actual.getRepository()) }
})

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-0000045320a1'
const LIFT = 'Energy Chart Press 4532'

describe.skipIf(!canRun)('energy-balance view over a real database (#4532)', () => {
  let pool: import('pg').Pool
  const today = todayInTz(TZ)
  // Only `Date` is faked, held at local midday, so a run that crosses Brisbane's midnight reads the
  // day it seeded.
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`DELETE FROM exercise_library WHERE name = $1`, [LIFT])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `energy-chart-${U}@example.com`, TZ])
    await pool.query(`INSERT INTO exercise_library (name, muscles, equipment) VALUES ($1, '[{"muscle":"chest","role":"main"}]'::jsonb, ARRAY['Barbell'])`, [LIFT])

    const lunch = (await pool.query(`INSERT INTO meal_types (user_id, name, sort_order) VALUES ($1,'Lunch',1) RETURNING id`, [U])).rows[0].id as string
    // A plan whose one meal is a lunch, answered "estimated" on a day with no lunch logged.
    const plan = (await pool.query(
      `INSERT INTO meal_plans (user_id, name, is_active, meals_per_day, target_calories, target_protein_g, target_carbs_g, target_fat_g)
       VALUES ($1,'Chart plan',true,1,1800,150,180,60) RETURNING id`, [U])).rows[0].id as string
    const variant = (await pool.query(
      `INSERT INTO meal_plan_variants (meal_plan_id, day_type, target_calories, target_protein_g, target_carbs_g, target_fat_g)
       VALUES ($1,'all',1800,150,180,60) RETURNING id`, [plan])).rows[0].id as string
    const planMeal = (await pool.query(
      `INSERT INTO meal_plan_meals (variant_id, meal_type_id, position, name, target_calories, target_protein_g, target_carbs_g, target_fat_g)
       VALUES ($1,$2,0,'Lunch',700,45,60,20) RETURNING id`, [variant, lunch])).rows[0].id as string

    for (let i = 1; i <= 14; i++) {
      const day = shiftDateStr(today, -i)
      const at = new Date(`${day}T12:00:00+10:00`)
      await pool.query(`INSERT INTO body_metrics (user_id, date, weight_kg, active_calories, steps) VALUES ($1,$2,80,$3,6000)`, [U, day, 350 + (i % 5) * 90])
      if (i === 14) {
        // No food at all: only the estimate counts on this day.
        await pool.query(`INSERT INTO plan_meal_answers (user_id, plan_meal_id, log_date, answer, est_calories) VALUES ($1,$2,$3,'estimated',700)`, [U, planMeal, day])
      } else {
        const item = (await pool.query(
          `INSERT INTO food_items (user_id, name, calories, protein_g, carbs_g, fat_g, source) VALUES ($1,$2,$3,40,50,15,'manual') RETURNING id`,
          [U, `Chart Meal ${i}`, 1700 + (i % 4) * 300])).rows[0].id as string
        await pool.query(`INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id) VALUES ($1,$2,$3,$4)`, [U, day, lunch, item])
      }
      // Evening check-in marking food logging finished, for every day but two.
      if (i !== 3 && i !== 9) {
        await pool.query(`INSERT INTO day_checkins (user_id, log_date, phase, food_logging_completed_at) VALUES ($1,$2,'evening',$3)`, [U, day, at])
      }
      const ws = (await pool.query(`INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1,'Upper',$2,$2) RETURNING id`, [U, at])).rows[0].id as string
      const log = (await pool.query(`INSERT INTO exercise_logs (workout_session_id, exercise_name, muscle_groups, logged_at, estimated_1rm) VALUES ($1,$2,ARRAY['chest'],$3,100) RETURNING id`, [ws, LIFT, at])).rows[0].id as string
      for (let n = 1; n <= 3; n++) await pool.query(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1,$2,$3,8)`, [log, n, 50 + ((i * 7) % 6) * 5])
    }
    authUser.id = U
  })

  afterAll(async () => {
    vi.useRealTimers()
    await pool?.query(`DELETE FROM plan_meal_answers WHERE user_id = $1`, [U])
    await pool?.query(`DELETE FROM meal_plans WHERE user_id = $1`, [U])
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool?.query(`DELETE FROM exercise_library WHERE name = $1`, [LIFT])
  })

  beforeEach(() => { failOnce.method = null; failOnce.hits = 0 })

  const get = async () => {
    const { GET } = await import('../route')
    const res = await GET(new Request('http://localhost/api/health-trends?view=energy-balance'))
    return { res, text: await res.text() }
  }

  it('an answer with nothing lost has no degraded key, and the seeded days really feed the chart', async () => {
    const { res, text } = await get()
    expect(res.status).toBe(200)
    expect(text).not.toContain('degraded')
    const body = JSON.parse(text) as { buckets: { count: number }[] }
    expect(body.buckets.reduce((s, b) => s + b.count, 0)).toBeGreaterThan(0)
  })

  const named: [string, string][] = [
    ['listDayCheckins', 'check-ins'],
    ['listMealLoggingCompleteness', 'logging completeness'],
    ['listPlanMealAnswersRange', 'meal estimates'],
    ['listMealLoggingStatusesRange', 'meal estimates'],
  ]
  for (const [method, name] of named) {
    it(`names "${name}" when ${method} fails once, with the rest of the answer present`, async () => {
      const healthy = JSON.parse((await get()).text)
      failOnce.method = method
      const { res, text } = await get()
      expect(failOnce.hits).toBe(1)
      expect(res.status).toBe(200)
      const body = JSON.parse(text)
      expect(body.degraded).toEqual([name])
      expect(body.view).toBe('energy-balance')
      expect(typeof body.insight).toBe('string')
      expect(Array.isArray(body.buckets)).toBe(true)
      // Only the mark is added; the next answer, with nothing lost, is the healthy one again.
      expect((await get()).text).toBe(JSON.stringify(healthy))
    })
  }
})
