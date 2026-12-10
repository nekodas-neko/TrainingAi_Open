// #4547 finding 8, against a real Postgres (skipped without DATABASE_URL): `computeAchievements` and
// the profile route with budget reads made to fail once. Covers what the mocked file beside this one
// cannot: that the lost reads reach the answer, sorted, with the verdicts they leave in doubt, and
// that a healthy answer carries neither key. Made-up account; the clock is held at local midday.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'

const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-000000455301'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: TZ } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

// Each named repository read rejects once, then answers as usual.
const failing = vi.hoisted(() => new Set<string>())
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const wrap = <R extends object>(repo: R): R => new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => failing.delete(String(name))
        ? Promise.reject(new Error('connection terminated unexpectedly'))
        : (value as (...a: unknown[]) => unknown).apply(target, args)
    },
  })
  return {
    ...actual,
    getRepository: async () => wrap(await actual.getRepository()),
    getRepositoryAsync: async () => wrap(await actual.getRepositoryAsync()),
  }
})

const canRun = !!process.env.DATABASE_URL
const today = todayInTz(TZ)

describe.skipIf(!canRun)('achievements on a real database with a budget read lost (#4547)', () => {
  let pool: import('pg').Pool
  const clean = () => pool.query(`DELETE FROM users WHERE id = $1`, [U])
  const compute = async () => (await import('@/lib/achievements')).computeAchievements(U, TZ)
  const profile = async () => {
    const { GET } = await import('@/app/api/profile/[userId]/route')
    const res = await GET(new Request(`http://x/api/profile/${U}`), { params: Promise.resolve({ userId: U }) })
    return { status: res.status, body: await res.json() as Record<string, unknown> }
  }

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${today}T12:00:00+10:00`) })
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await clean()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone, display_name, name, friend_code) VALUES ($1, 't4553@example.com', 'x', $2, 'Tester', 'Tester', 'T4553A')`,
      [U, TZ])
    await pool.query(`INSERT INTO nutrition_targets (user_id, calories) VALUES ($1, 2000)`, [U])
    const meal = (await pool.query(`INSERT INTO meal_types (user_id, name, sort_order) VALUES ($1, 'Lunch', 1) RETURNING id`, [U])).rows[0].id
    for (let i = 1; i <= 8; i++) {
      const day = shiftDateStr(today, -i)
      const item = (await pool.query(
        `INSERT INTO food_items (user_id, name, calories, protein_g, carbs_g, fat_g, source) VALUES ($1, 'Made Up Food', 1950, 10, 20, 5, 'manual') RETURNING id`, [U])).rows[0].id
      await pool.query(`INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, logged_at) VALUES ($1, $2, $3, $4, $5)`,
        [U, day, meal, item, new Date(`${day}T12:00:00+10:00`)])
    }
  })
  beforeEach(() => { failing.clear() })
  afterAll(async () => { vi.useRealTimers(); if (canRun) await clean() })

  it('a healthy answer has no degraded and no unsure key, here or on the profile', async () => {
    const result = await compute()
    expect(result).not.toHaveProperty('degraded')
    expect(result).not.toHaveProperty('unsure')
    expect(result.achievements.find(a => a.id === 'calorie_goal_7')?.unlocked).toBe(true)
    const own = await profile()
    expect(own.status).toBe(200)
    expect(own.body).not.toHaveProperty('degraded')
  })

  it('names every read lost in one pass, sorted, and puts only the calorie trophies in doubt', async () => {
    // Lost in this order: measured RMR first, then the budget activities read.
    failing.add('listMeasuredRmr').add('getSourceActivitySessions')
    const result = await compute()
    expect(result.degraded).toEqual(['budget activities', 'measured RMR'])
    expect(result.unsure).toEqual(['calorie_goal_30', 'calorie_goal_7'])
    expect(failing.size).toBe(0)
    // The next pass is healthy again.
    expect(await compute()).not.toHaveProperty('degraded')
  })

  it('a lost whole-budget read is named, and the calorie verdict it changes is the one in doubt', async () => {
    failing.add('listBudgetBodyMetrics')
    const result = await compute()
    expect(result.degraded).toEqual(['calorie budgets'])
    expect(result.unsure).toContain('calorie_goal_7')
  })

  it('the profile keeps answering and carries the lost reads', async () => {
    failing.add('getBodyFatCalibration')
    const own = await profile()
    expect(own.status).toBe(200)
    expect(own.body.degraded).toEqual(['body-fat calibration'])
  })
})
