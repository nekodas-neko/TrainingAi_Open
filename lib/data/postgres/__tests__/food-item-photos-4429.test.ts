// #4429. The photo read by id: the caller's own foods, retired ones included (a log still points at
// them), never another user's. Runs only against a local dev Postgres.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

const canRun = !!process.env.DATABASE_URL
const OWNER = '00000000-0000-4000-8000-000000004429'
const OTHER = '00000000-0000-4000-8000-000000014429'

describe.skipIf(!canRun)('listFoodItemPhotos', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  const food = (userId: string, name: string, imageDataUri: string | null) =>
    repo.createFoodItem(userId, {
      name, brand: null, servingSizeG: 100, calories: 100, proteinG: 0, carbsG: 0, fatG: 0,
      source: 'manual', region: 'AU', imageDataUri,
    } as never)
  const cleanup = () => pool.query(`DELETE FROM food_items WHERE user_id = ANY($1)`, [[OWNER, OTHER]])

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    pool = getPool()
    repo = await (await import('@/lib/data')).getRepositoryAsync()
    for (const id of [OWNER, OTHER]) {
      await pool.query(
        `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`,
        [id, `r4429-${id}@example.com`])
    }
    await cleanup()
  })
  afterAll(async () => {
    if (!canRun) return
    await cleanup()
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[OWNER, OTHER]])
  })

  it('answers the caller’s foods only', async () => {
    const mine = await food(OWNER, 'Made-up jam', 'data:image/jpeg;base64,QUJD')
    const retired = await food(OWNER, 'Made-up oats', 'data:image/jpeg;base64,REVG')
    await pool.query(`UPDATE food_items SET deleted_at = now() WHERE id = $1`, [retired.id])
    const theirs = await food(OTHER, 'Made-up theirs', 'data:image/jpeg;base64,R0hJ')
    const got = await repo.listFoodItemPhotos(OWNER, [mine.id, retired.id, theirs.id])
    expect(got.sort((a, b) => a.imageDataUri!.localeCompare(b.imageDataUri!))).toEqual([
      { id: mine.id, imageDataUri: 'data:image/jpeg;base64,QUJD' },
      { id: retired.id, imageDataUri: 'data:image/jpeg;base64,REVG' },
    ])
    expect(await repo.listFoodItemPhotos(OWNER, [])).toEqual([])
  })
})
