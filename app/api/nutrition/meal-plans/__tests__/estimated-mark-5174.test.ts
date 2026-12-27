/**
 * #5174: an ingredient marked `estimated` (its per-100 g figures are a guess) lost the mark when the plan was
 * saved, because the save routes validated it with the schema the model fills.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names and numbers; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: 'Australia/Brisbane' } }) }))
vi.mock('ai', async original => ({ ...await original<typeof import('ai')>(), generateObject: vi.fn(async () => { throw new Error('no model call expected') }) }))
vi.mock('@/lib/health/energy-balance-service', () => ({
  computeEnergyBalance: async () => ({ balance: { staticTarget: 2000, target: 2000, base: 2000, goalMode: 'manual' } }),
}))
vi.mock('@trainingai/shared/nutrition/calorie-balance', async original => ({
  ...await original<typeof import('@trainingai/shared/nutrition/calorie-balance')>(),
  budgetProvenance: () => ({ base: 2000 }),
}))

const guessed = { name: 'Q5174 loaf', weightG: 100, caloriesPer100g: 200, proteinPer100g: 10, carbsPer100g: 30, fatPer100g: 4, estimated: true }
const known = { name: 'Q5174 bean', weightG: 100, caloriesPer100g: 100, proteinPer100g: 8, carbsPer100g: 15, fatPer100g: 1 }
const req = (body: unknown, method = 'POST') =>
  new Request('http://x/api', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const planBody = (ingredients: unknown[]) => {
  const macros = { targetCalories: 500, targetProteinG: 30, targetCarbsG: 50, targetFatG: 15 }
  return {
    name: 'Q5174', mealsPerDay: 1, ...macros,
    variants: [{ dayType: 'all', ...macros, meals: [{ position: 0, name: 'Meal', ...macros, ingredients }] }],
  }
}

describe.skipIf(!canRun)('the estimate mark on a saved meal plan (#5174)', () => {
  let pool: import('pg').Pool
  let plans: typeof import('@/app/api/nutrition/meal-plans/route')
  let meals: typeof import('@/app/api/nutrition/meal-plans/meals/[mealId]/route')
  let generate: typeof import('@/app/api/nutrition/meal-plans/generate/route')

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    plans = await import('@/app/api/nutrition/meal-plans/route')
    meals = await import('@/app/api/nutrition/meal-plans/meals/[mealId]/route')
    generate = await import('@/app/api/nutrition/meal-plans/generate/route')
  })
  afterAll(async () => { if (pool) await pool.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x','Australia/Brisbane')`, [U, `q5174-${U}@example.com`])
  })

  /** What a later read of the plan returns for its one meal. */
  const read = async () => {
    const body = await (await plans.GET()).json() as { plans: { variants: { meals: { id: string; ingredients: unknown[] }[] }[] }[] }
    return body.plans[0].variants[0].meals[0]
  }
  const save = async (ingredients: unknown[]) => {
    expect((await plans.POST(req(planBody(ingredients)))).status).toBe(201)
    return read()
  }

  it('keeps the mark through a plan save and a read, and adds none where none was sent', async () => {
    expect((await save([guessed, known])).ingredients).toEqual([guessed, known])
  })

  it('keeps the mark through a meal edit, with and without portioning to target', async () => {
    const meal = await save([known])
    const edit = async (body: Record<string, unknown>) => {
      expect((await meals.PATCH(req(body, 'PATCH'), { params: Promise.resolve({ mealId: meal.id }) })).status).toBe(200)
      return (await read()).ingredients as { name: string; estimated?: boolean }[]
    }
    expect(await edit({ ingredients: [guessed] })).toEqual([guessed])
    // An older phone never sends the field.
    expect(await edit({ ingredients: [known] })).toEqual([known])
    // Already on the meal's targets, so the portioning needs no top-up and no model.
    await pool.query(`UPDATE meal_plan_meals SET target_calories = 200, target_protein_g = 10, target_carbs_g = 30, target_fat_g = 4 WHERE id = $1`, [meal.id])
    expect((await edit({ ingredients: [guessed], scaleToTarget: true })).map(i => i.estimated)).toEqual([true])
  })

  it('returns a kept typed meal from generate with its mark, so the accepted plan still has it', async () => {
    const res = await generate.POST(req({ mealCount: 2, keepMeals: [{ name: 'Typed', ingredients: [guessed] }, { name: 'Other', ingredients: [known] }] }))
    expect(res.status).toBe(200)
    const text = JSON.stringify(await res.json())
    expect(text).toContain('Q5174 loaf')
    expect(text).toContain('"estimated":true')
  })

  it('keeps a saved food\u2019s origin through a plan save, a read and a meal edit (#5270)', async () => {
    const stated = { ...known, statedEnergy: true }
    const meal = await save([stated])
    expect(meal.ingredients).toEqual([stated])
    expect((await meals.PATCH(req({ ingredients: [stated, known] }, 'PATCH'), { params: Promise.resolve({ mealId: meal.id }) })).status).toBe(200)
    expect((await read()).ingredients).toEqual([stated, known])
  })

  it('still refuses a mark that is not true or false', async () => {
    expect((await plans.POST(req(planBody([{ ...known, estimated: 'yes' }])))).status).toBe(400)
  })
})
