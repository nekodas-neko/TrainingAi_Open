// #4803: a deleted saved meal keeps its name and items (food logs still point at the row) but no photo.
//
// Runs only against a real local dev Postgres, skips cleanly in CI without DATABASE_URL.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const USER_A = '00000000-0000-4000-8000-000000480401'
const USER_B = '00000000-0000-4000-8000-000000480402'
const PHOTO = 'data:image/png;base64,AAAA'

describe.skipIf(!canRun)('saved meal delete clears the photo (#4803)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let foodId: string

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepositoryAsync } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepositoryAsync()
    for (const [id, email] of [[USER_A, 'n4803-meal-a'], [USER_B, 'n4803-meal-b']]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane')
         ON CONFLICT (id) DO NOTHING`, [id, `${email}@example.com`])
    }
    foodId = (await repo.createFoodItem(USER_A, {
      name: 'Test oats', servingSizeG: 40, calories: 150, proteinG: 5, carbsG: 27, fatG: 3,
      source: 'manual', region: 'AU',
    })).id
  })

  beforeEach(async () => {
    await pool.query(`DELETE FROM saved_meals WHERE user_id = ANY($1::uuid[])`, [[USER_A, USER_B]])
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query(`DELETE FROM saved_meals WHERE user_id = ANY($1::uuid[])`, [[USER_A, USER_B]])
    await pool.query(`DELETE FROM food_items WHERE user_id = ANY($1::uuid[])`, [[USER_A, USER_B]])
    await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[USER_A, USER_B]])
  })

  const row = async (id: string) =>
    (await pool.query<{ name: string; image_data_uri: string | null; deleted_at: Date | null }>(
      `SELECT name, image_data_uri, deleted_at FROM saved_meals WHERE id = $1`, [id])).rows[0]
  const withPhoto = async (userId: string) => {
    const meal = await repo.createSavedMeal(userId, 'Porridge', [{ foodItemId: foodId, quantityMultiplier: 1 }])
    await pool.query(`UPDATE saved_meals SET image_data_uri = $2 WHERE id = $1`, [meal.id, PHOTO])
    return meal
  }

  it('clears the photo in the same update that sets deleted_at, and keeps the name', async () => {
    const meal = await withPhoto(USER_A)
    expect((await row(meal.id)).image_data_uri).toBe(PHOTO)
    expect(await repo.deleteSavedMeal(meal.id, USER_A)).toBe(true)
    const after = await row(meal.id)
    expect(after.deleted_at).not.toBeNull()
    expect(after.image_data_uri).toBeNull()
    expect(after.name).toBe('Porridge')
  })

  it("another user's delete matches nothing and leaves the photo", async () => {
    const meal = await withPhoto(USER_A)
    expect(await repo.deleteSavedMeal(meal.id, USER_B)).toBe(false)
    const after = await row(meal.id)
    expect(after.deleted_at).toBeNull()
    expect(after.image_data_uri).toBe(PHOTO)
  })
})
