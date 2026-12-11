// #4532. The daily digest over a real Postgres, with the real balance and the real estimate rules. A made-up
// account has 1,500 kcal logged at dinner and a plan lunch answered "estimated" at 600. With the profile
// missing, or the body-metrics read lost once inside the balance, the digest says 2,100 and quotes no
// budget. Runs only against a real Postgres (DATABASE_URL); every row is removed afterwards.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'

vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const authUser = { id: '' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))

// The balance reads a window of body metrics; the digest reads today alone. Only the window read throws.
const lose = vi.hoisted(() => ({ windowRead: false, hits: 0 }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const wrap = <R extends object>(repo: R): R => new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        if (name === 'listBodyMetrics' && lose.windowRead && args[1] !== args[2]) {
          lose.hits++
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
const U = '00000000-0000-4000-8000-0000045320b1'

describe.skipIf(!canRun)('daily digest over a real database when the balance is lost (#4532)', () => {
  let pool: import('pg').Pool
  const today = todayInTz(TZ)
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)

  const setProfile = (complete: boolean) => pool.query(
    `UPDATE users SET height_cm = $2, date_of_birth = $3, sex = $4, fitness_goal = 'maintain' WHERE id = $1`,
    [U, complete ? 180 : null, complete ? '1990-01-01' : null, complete ? 'male' : null])

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: MIDDAY })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `digest-lost-balance-${U}@example.com`, TZ])
    const lunch = (await pool.query(`INSERT INTO meal_types (user_id, name, sort_order, time_start_hour, time_end_hour) VALUES ($1,'Lunch',1,11,15) RETURNING id`, [U])).rows[0].id as string
    const dinner = (await pool.query(`INSERT INTO meal_types (user_id, name, sort_order, time_start_hour, time_end_hour) VALUES ($1,'Dinner',2,17,22) RETURNING id`, [U])).rows[0].id as string
    const plan = (await pool.query(
      `INSERT INTO meal_plans (user_id, name, is_active, meals_per_day, target_calories, target_protein_g, target_carbs_g, target_fat_g)
       VALUES ($1,'Digest plan',true,1,1800,150,180,60) RETURNING id`, [U])).rows[0].id as string
    const variant = (await pool.query(
      `INSERT INTO meal_plan_variants (meal_plan_id, day_type, target_calories, target_protein_g, target_carbs_g, target_fat_g)
       VALUES ($1,'all',1800,150,180,60) RETURNING id`, [plan])).rows[0].id as string
    const planMeal = (await pool.query(
      `INSERT INTO meal_plan_meals (variant_id, meal_type_id, position, name, target_calories, target_protein_g, target_carbs_g, target_fat_g)
       VALUES ($1,$2,0,'Lunch',600,45,60,20) RETURNING id`, [variant, lunch])).rows[0].id as string
    await pool.query(`INSERT INTO plan_meal_answers (user_id, plan_meal_id, log_date, answer, est_calories) VALUES ($1,$2,$3,'estimated',600)`, [U, planMeal, today])
    const item = (await pool.query(
      `INSERT INTO food_items (user_id, name, calories, protein_g, carbs_g, fat_g, source) VALUES ($1,'Digest Dinner',1500,90,150,60,'manual') RETURNING id`, [U])).rows[0].id as string
    await pool.query(`INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id) VALUES ($1,$2,$3,$4)`, [U, today, dinner, item])
    for (const i of [1, 2, 3]) {
      await pool.query(`INSERT INTO body_metrics (user_id, date, weight_kg, steps) VALUES ($1,$2,80,5000)`, [U, shiftDateStr(today, -i)])
    }
    authUser.id = U
  })

  afterAll(async () => {
    vi.useRealTimers()
    await pool?.query(`DELETE FROM plan_meal_answers WHERE user_id = $1`, [U])
    await pool?.query(`DELETE FROM meal_plans WHERE user_id = $1`, [U])
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
  })

  beforeEach(async () => { lose.windowRead = false; lose.hits = 0; await setProfile(true) })

  const digestOf = async () => {
    const { POST } = await import('../route')
    const res = await POST(new Request('http://localhost/api/daily-digest', { method: 'POST' }))
    expect(res.status).toBe(200)
    return (await res.json() as { digest: string | null }).digest ?? ''
  }

  it('healthy: 2,100 against the day\'s budget', async () => {
    const text = await digestOf()
    expect(text).toContain('2,100 of your')
    expect(text).toContain('kcal budget')
  })

  it('the body-metrics read lost once inside the balance: 2,100 kcal, no budget', async () => {
    lose.windowRead = true
    const text = await digestOf()
    expect(lose.hits).toBeGreaterThan(0)
    expect(text).toContain('2,100 kcal')
    expect(text).not.toContain('budget')
  })

  it('no profile on file: 2,100 kcal, no budget', async () => {
    await setProfile(false)
    const text = await digestOf()
    expect(text).toContain('2,100 kcal')
    expect(text).not.toContain('budget')
  })
})
