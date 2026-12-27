// #5274. Skip a planned meal, undo, let the app estimate it, skip again. The slot then holds a
// deleted row and a live one, and the revive updated both into live rows, which the unique index on
// live rows refuses. Runs only against a real local dev Postgres.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000005274'
const DATE = '2026-08-14'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: USER, timezone: 'Australia/Brisbane' } }) }))

describe.skipIf(!canRun)('skipping a planned meal a second time (#5274)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let meal = ''

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, 'pma-5274@example.com', 'x', 'Australia/Brisbane')
       ON CONFLICT (id) DO NOTHING`, [USER])
    const target = { targetCalories: 1800, targetProteinG: 150, targetCarbsG: 180, targetFatG: 60 }
    const plan = await repo.createMealPlan(USER, {
      name: 'Made-up plan', mealsPerDay: 1, ...target, activate: false,
      variants: [{ dayType: 'all', ...target, meals: [{ position: 0, name: 'Breakfast', ...target }] }],
    })
    meal = plan.variants[0].meals[0].id
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query('DELETE FROM plan_meal_answers WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM meal_plans WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM users WHERE id = $1', [USER])
  })

  beforeEach(async () => { await pool.query('DELETE FROM plan_meal_answers WHERE user_id = $1', [USER]) })

  const push = async (payload: Record<string, unknown>) => (await repo.pushMutations(USER, [{
    id: randomUUID(), domain: 'plan_meal_answers', date: DATE,
    payload: { planMealId: meal, logDate: DATE, ...payload },
  }])).errors
  const call = async (method: 'POST' | 'DELETE') => {
    const route = await import('@/app/api/nutrition/plan-meal-answers/route')
    const res = await route[method](new NextRequest('http://localhost/api/nutrition/plan-meal-answers', {
      method, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planMealId: meal, logDate: DATE }),
    }))
    return res.status
  }
  const estimate = { answer: 'estimated', estCalories: 500, estProteinG: 30, estCarbsG: 50, estFatG: 15, estBiasKcal: 0 }
  const rows = async () => (await pool.query(
    `SELECT answer, est_calories AS kcal, deleted_at IS NOT NULL AS deleted
       FROM plan_meal_answers WHERE user_id = $1 ORDER BY deleted`, [USER])).rows
  const oneSkipOneGone = [
    { answer: 'no', kcal: null, deleted: false },
    { answer: 'no', kcal: null, deleted: true },
  ]

  it('through the push route', async () => {
    expect(await push({ answer: 'no' })).toEqual([])
    expect(await push({ deleted: true })).toEqual([])
    expect(await push(estimate)).toEqual([])
    expect(await push({ answer: 'no' })).toEqual([])
    expect(await rows()).toEqual(oneSkipOneGone)
  })

  it('through the web route', async () => {
    expect(await call('POST')).toBe(200)
    expect(await call('DELETE')).toBe(200)
    expect(await push(estimate)).toEqual([])
    expect(await call('POST')).toBe(200)
    expect(await rows()).toEqual(oneSkipOneGone)
  })

  it('revives one of several deleted rows, and two phones at once leave one live row', async () => {
    await pool.query(
      `INSERT INTO plan_meal_answers (user_id, plan_meal_id, log_date, answer, deleted_at)
       VALUES ($1, $2, $3, 'no', now()), ($1, $2, $3, 'no', now())`, [USER, meal, DATE])
    for (let n = 0; n < 10; n++) {
      expect((await Promise.all([push({ answer: 'no' }), push({ answer: 'no' })])).flat()).toEqual([])
      expect((await rows()).map(r => r.deleted)).toEqual([false, true])
      expect(await push({ deleted: true })).toEqual([])
      expect((await rows()).map(r => r.deleted)).toEqual([true, true])
    }
  })
})
