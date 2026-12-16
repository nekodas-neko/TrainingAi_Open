// #4821. The usual-portion Trial reads, per food, the quantities it was logged at, and per saved meal, the protein of each time it was eaten. Real database; made-up account and foods.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const USER = randomUUID()
const OTHER = randomUUID()

describe.skipIf(!canRun)('usualFoodLogs (#4821)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  let mealType: string
  let yogurt: string
  let oats: string
  let retired: string
  let otherFood: string
  let bowl: string
  let goneBowl: string

  async function log(user: string, food: string, date: string, qty: number, opts: { deleted?: boolean; meal?: string | null; group?: string | null } = {}) {
    await pool.query(
      `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, quantity_multiplier, deleted_at, saved_meal_id, meal_group_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [user, date, mealType, food, qty, opts.deleted ? new Date().toISOString() : null, opts.meal ?? null, opts.group ?? null])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const u of [USER, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`, [u, `t4821-${u}@example.com`])
    }
    mealType = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Test meal') RETURNING id`, [USER])).rows[0].id
    yogurt = (await pool.query(`INSERT INTO food_items (user_id, name, serving_size_g, calories, protein_g, source) VALUES ($1, 'Test yogurt', 100, 60, 10, 'manual') RETURNING id`, [USER])).rows[0].id
    oats = (await pool.query(`INSERT INTO food_items (user_id, name, calories, protein_g, source) VALUES ($1, 'Test oats', 100, 5, 'manual') RETURNING id`, [USER])).rows[0].id
    retired = (await pool.query(`INSERT INTO food_items (user_id, name, calories, protein_g, source, deleted_at) VALUES ($1, 'Test retired', 100, 5, 'manual', now()) RETURNING id`, [USER])).rows[0].id
    otherFood = (await pool.query(`INSERT INTO food_items (user_id, name, calories, protein_g, source) VALUES ($1, 'Other food', 80, 30, 'manual') RETURNING id`, [OTHER])).rows[0].id
    bowl = (await pool.query(`INSERT INTO saved_meals (user_id, name) VALUES ($1, 'Test bowl') RETURNING id`, [USER])).rows[0].id
    goneBowl = (await pool.query(`INSERT INTO saved_meals (user_id, name, deleted_at) VALUES ($1, 'Test gone bowl', now()) RETURNING id`, [USER])).rows[0].id
    await log(USER, yogurt, '2026-11-10', 2)
    await log(USER, yogurt, '2026-11-11', 2)
    await log(USER, yogurt, '2026-11-12', 3)
    await log(USER, yogurt, '2026-11-13', 9, { deleted: true }) // deleted: ignored
    await log(USER, yogurt, '2026-10-01', 7) // outside the window
    await log(USER, oats, '2026-11-10', 1.5)
    await log(USER, retired, '2026-11-10', 1) // merged away: ignored
    // A saved meal eaten twice, each time as two rows sharing a group: one line each time.
    const g1 = randomUUID()
    const g2 = randomUUID()
    await log(USER, yogurt, '2026-11-14', 1, { meal: bowl, group: g1 }) // 10 g
    await log(USER, oats, '2026-11-14', 2, { meal: bowl, group: g1 }) // 10 g
    await log(USER, yogurt, '2026-11-15', 3, { meal: bowl, group: g2 }) // 30 g
    await log(USER, yogurt, '2026-11-15', 1, { meal: goneBowl, group: randomUUID() })
    // Another account's food, logged under its own meal type.
    const otherMeal = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Other meal') RETURNING id`, [OTHER])).rows[0].id
    await pool.query(`INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, quantity_multiplier) VALUES ($1, '2026-11-10', $2, $3, 1)`, [OTHER, otherMeal, otherFood])
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query('DELETE FROM food_logs WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM saved_meals WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM food_items WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM meal_types WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [[USER, OTHER]])
  })

  it('returns the live quantities of each food logged on its own, for this account only', async () => {
    const r = await repo.usualFoodLogs(USER, '2026-11-01', '2026-11-30')
    const byName = Object.fromEntries(r.foods.map((f) => [f.name, f]))
    expect(Object.keys(byName).sort()).toEqual(['Test oats', 'Test yogurt'])
    expect(byName['Test yogurt'].quantities.slice().sort()).toEqual([2, 2, 3])
    expect(byName['Test oats'].quantities).toEqual([1.5])
    expect(await repo.usualFoodLogs(randomUUID(), '2026-11-01', '2026-11-30')).toEqual({ foods: [], meals: [] })
  })

  it('returns one protein figure per time a live saved meal was eaten, and leaves a deleted meal out', async () => {
    const r = await repo.usualFoodLogs(USER, '2026-11-01', '2026-11-30')
    expect(r.meals).toHaveLength(1)
    expect(r.meals[0].name).toBe('Test bowl')
    expect(r.meals[0].proteins.slice().sort((a, b) => a - b)).toEqual([20, 30])
  })

  it('is bounded: only the newest logs up to the limit are read', async () => {
    const r = await repo.usualFoodLogs(USER, '2026-11-01', '2026-11-30', 1)
    expect(r.foods.flatMap((f) => f.quantities)).toHaveLength(1)
  })
})
