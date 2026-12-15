// #4312: deleting a saved meal leaves a tombstone, so a queued create or edit from a phone that
// has not synced the delete cannot bring the meal back.
//
// Runs only against a real local dev Postgres, skips cleanly in CI without DATABASE_URL.
import { SAVED_MEAL_DELETED_WARNING } from '@trainingai/shared/errors'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000004312', timezone: 'Australia/Brisbane' } })),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

const canRun = !!process.env.DATABASE_URL
const USER_A = '00000000-0000-4000-8000-000000004312'
const USER_B = '00000000-0000-4000-8000-000000004313'

describe.skipIf(!canRun)('saved meal delete tombstone (#4312)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let foodId: string
  let mealTypeId: string

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const [id, email] of [[USER_A, 'sm-tomb-a'], [USER_B, 'sm-tomb-b']]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
         ON CONFLICT (id) DO NOTHING`,
        [id, `${email}@example.com`],
      )
    }
    const item = await repo.createFoodItem(USER_A, {
      name: 'Test oats', servingSizeG: 40, calories: 150, proteinG: 5, carbsG: 27, fatG: 3,
      source: 'manual', region: 'AU',
    })
    foodId = item.id
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO meal_types (user_id, name, sort_order) VALUES ($1, 'Tomb lunch', 1) RETURNING id`, [USER_A],
    )
    mealTypeId = rows[0].id
  })

  beforeEach(async () => {
    await pool.query(`DELETE FROM food_logs WHERE user_id = ANY($1::uuid[])`, [[USER_A, USER_B]])
    await pool.query(`DELETE FROM saved_meals WHERE user_id = ANY($1::uuid[])`, [[USER_A, USER_B]])
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM food_logs WHERE user_id = ANY($1::uuid[])`, [[USER_A, USER_B]])
    await pool.query(`DELETE FROM saved_meals WHERE user_id = ANY($1::uuid[])`, [[USER_A, USER_B]])
    await pool.query(`DELETE FROM meal_types WHERE user_id = ANY($1::uuid[])`, [[USER_A, USER_B]])
    await pool.query(`DELETE FROM food_items WHERE user_id = ANY($1::uuid[])`, [[USER_A, USER_B]])
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[USER_A, USER_B]])
  })

  const items = () => [{ foodItemId: foodId, quantityMultiplier: 1 }]
  const row = async (id: string) =>
    (await pool.query<{ name: string; deleted_at: Date | null }>(
      `SELECT name, deleted_at FROM saved_meals WHERE id = $1`, [id])).rows[0]

  it('delete keeps the row as a tombstone and the list leaves it out', async () => {
    const meal = await repo.createSavedMeal(USER_A, 'Porridge', items())
    expect(await repo.deleteSavedMeal(meal.id, USER_A)).toBe(true)
    expect((await row(meal.id)).deleted_at).not.toBeNull()
    expect((await repo.listSavedMeals(USER_A)).map(m => m.id)).not.toContain(meal.id)
    // A second delete matches nothing (404 on the route), it does not re-stamp.
    expect(await repo.deleteSavedMeal(meal.id, USER_A)).toBe(false)
  })

  it('a replayed create and a replayed edit leave a deleted meal deleted, without erroring', async () => {
    const id = '11111111-1111-4111-8111-000000004312'
    await repo.createSavedMeal(USER_A, 'Porridge', items(), id)
    await repo.deleteSavedMeal(id, USER_A)
    const stamp = (await row(id)).deleted_at

    await expect(repo.createSavedMeal(USER_A, 'Porridge', items(), id)).rejects.toMatchObject({ name: 'SavedMealDeletedError' })
    await expect(repo.updateSavedMeal(id, USER_A, 'Porridge v2', items(), 2, undefined, [mealTypeId])).rejects.toMatchObject({ name: 'SavedMealDeletedError' })

    const after = await row(id)
    expect(after.deleted_at).toEqual(stamp)
    expect(after.name).toBe('Porridge')
    expect((await repo.listSavedMeals(USER_A)).map(m => m.id)).not.toContain(id)
  })

  it('the offline replay path accepts them too', async () => {
    const id = '22222222-2222-4222-8222-000000004312'
    await repo.createSavedMeal(USER_A, 'Porridge', items(), id)
    await repo.deleteSavedMeal(id, USER_A)
    const res = await repo.pushMutations(USER_A, [
      { id: 'm1', domain: 'saved_meals', date: '2026-12-01', payload: { id, name: 'Porridge', items: items() } },
    ] as never)
    expect(res.errors ?? []).toEqual([])
    // The answer says the write was skipped, so the phone settles it instead of waiting on a read-back.
    expect(res.processed).toBe(1)
    expect(res.warnings).toEqual([{ id: 'm1', domain: 'saved_meals', date: '2026-12-01', warning: SAVED_MEAL_DELETED_WARNING }])
    expect((await row(id)).deleted_at).not.toBeNull()
    expect((await repo.listSavedMeals(USER_A)).map(m => m.id)).not.toContain(id)
  })

  it('food logs keep pointing at the tombstoned meal', async () => {
    const meal = await repo.createSavedMeal(USER_A, 'Porridge', items())
    const log = await repo.createFoodLog(USER_A, {
      date: '2026-12-01', mealTypeId, foodItemId: foodId, quantityMultiplier: 1, savedMealId: meal.id,
    } as never)
    await repo.deleteSavedMeal(meal.id, USER_A)
    const { rows } = await pool.query(`SELECT saved_meal_id FROM food_logs WHERE id = $1`, [log.id])
    expect(rows[0].saved_meal_id).toBe(meal.id)
    // A queued log from an unsynced phone naming the deleted meal is still valid.
    expect(await repo.foodLogRefsValid(USER_A, mealTypeId, foodId, meal.id)).toBe(true)
  })

  it('a plan meal built from the deleted meal is unlinked, as ON DELETE SET NULL did', async () => {
    const meal = await repo.createSavedMeal(USER_A, 'Porridge', items())
    const other = await repo.createSavedMeal(USER_A, 'Toast', items())
    const { rows: [plan] } = await pool.query<{ id: string }>(
      `INSERT INTO meal_plans (user_id, name, meals_per_day, target_calories, target_protein_g, target_carbs_g, target_fat_g)
       VALUES ($1, 'Tomb plan', 2, 2000, 100, 200, 60) RETURNING id`, [USER_A])
    const { rows: [variant] } = await pool.query<{ id: string }>(
      `INSERT INTO meal_plan_variants (meal_plan_id, day_type, target_calories, target_protein_g, target_carbs_g, target_fat_g)
       VALUES ($1, 'training', 2000, 100, 200, 60) RETURNING id`, [plan.id])
    for (const [pos, savedId] of [[1, meal.id], [2, other.id]] as const) {
      await pool.query(
        `INSERT INTO meal_plan_meals (variant_id, saved_meal_id, position, name, target_calories, target_protein_g, target_carbs_g, target_fat_g)
         VALUES ($1, $2, $3, 'Plan meal', 500, 30, 60, 15)`, [variant.id, savedId, pos])
    }
    try {
      await repo.deleteSavedMeal(meal.id, USER_A)
      const { rows } = await pool.query(`SELECT position, saved_meal_id FROM meal_plan_meals WHERE variant_id = $1 ORDER BY position`, [variant.id])
      expect(rows).toEqual([{ position: 1, saved_meal_id: null }, { position: 2, saved_meal_id: other.id }])
    } finally {
      await pool.query(`DELETE FROM meal_plans WHERE id = $1`, [plan.id])
    }
  })

  it('another user cannot delete or revive it, and still gets a refusal on a foreign id', async () => {
    const id = '33333333-3333-4333-8333-000000004312'
    await repo.createSavedMeal(USER_A, 'Porridge', items(), id)
    expect(await repo.deleteSavedMeal(id, USER_B)).toBe(false)
    expect((await row(id)).deleted_at).toBeNull()
    await expect(repo.updateSavedMeal(id, USER_B, 'Hijack', [])).rejects.toThrow()
  })

  it('the web routes answer success for a replayed create or edit of a deleted meal', async () => {
    const id = '44444444-4444-4444-8444-000000004312'
    await repo.createSavedMeal(USER_A, 'Porridge', items(), id)
    await repo.deleteSavedMeal(id, USER_A)
    const body = JSON.stringify({ id, name: 'Porridge', items: items(), servings: 1 })
    const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body }
    const { POST } = await import('@/app/api/nutrition/saved-meals/route')
    const created = await POST(new Request('http://x/api/nutrition/saved-meals', init))
    expect(created.status).toBe(200)
    const { PUT } = await import('@/app/api/nutrition/saved-meals/[id]/route')
    const edited = await PUT(new Request(`http://x/api/nutrition/saved-meals/${id}`, { ...init, method: 'PUT' }), { params: Promise.resolve({ id }) })
    expect(edited.status).toBe(200)
    expect((await row(id)).deleted_at).not.toBeNull()
  })
})
