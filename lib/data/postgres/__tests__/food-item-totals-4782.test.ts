// #4782. The food-sources trial reads, per food, the summed quantity and live log count. Real database; made-up account and foods.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const USER = randomUUID()
const OTHER = randomUUID()

describe.skipIf(!canRun)('foodItemTotals (#4782)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  let mealType: string
  let oats: string
  let eggs: string
  let otherFood: string

  async function log(user: string, food: string, date: string, qty: number, deleted = false) {
    await pool.query(
      `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, quantity_multiplier, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [user, date, mealType, food, qty, deleted ? new Date().toISOString() : null])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const u of [USER, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`, [u, `t4782-${u}@example.com`])
    }
    mealType = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Test meal') RETURNING id`, [USER])).rows[0].id
    oats = (await pool.query(`INSERT INTO food_items (user_id, name, calories, protein_g, fiber_g, source) VALUES ($1, 'Test oats', 100, 5, 4, 'manual') RETURNING id`, [USER])).rows[0].id
    eggs = (await pool.query(`INSERT INTO food_items (user_id, name, calories, protein_g, source) VALUES ($1, 'Test eggs', 80, 12, 'manual') RETURNING id`, [USER])).rows[0].id
    otherFood = (await pool.query(`INSERT INTO food_items (user_id, name, calories, protein_g, source) VALUES ($1, 'Other food', 80, 30, 'manual') RETURNING id`, [OTHER])).rows[0].id
    await log(USER, oats, '2026-11-10', 1.5)
    await log(USER, oats, '2026-11-11', 1.5)
    await log(USER, eggs, '2026-11-11', 2)
    await log(USER, eggs, '2026-11-12', 9, true) // deleted: ignored, and its day does not count
    await log(USER, oats, '2026-10-01', 1) // outside the window
    // Another account's food, logged under its own meal type.
    const otherMeal = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Other meal') RETURNING id`, [OTHER])).rows[0].id
    await pool.query(`INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, quantity_multiplier) VALUES ($1, '2026-11-10', $2, $3, 1)`, [OTHER, otherMeal, otherFood])
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query('DELETE FROM food_logs WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM food_items WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM meal_types WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [[USER, OTHER]])
  })

  it('sums quantity and counts live logs per food over the window, with the days that have one, for this account only', async () => {
    const r = await repo.foodItemTotals(USER, '2026-11-01', '2026-11-30')
    expect(r.days).toBe(2)
    const byName = Object.fromEntries(r.items.map((i) => [i.name, i]))
    expect(Object.keys(byName).sort()).toEqual(['Test eggs', 'Test oats'])
    expect(byName['Test oats']).toMatchObject({ quantity: 3, logs: 2, proteinG: 5, fiberG: 4 })
    expect(byName['Test eggs']).toMatchObject({ quantity: 2, logs: 1, proteinG: 12, fiberG: null })
    expect(await repo.foodItemTotals(randomUUID(), '2026-11-01', '2026-11-30')).toEqual({ days: 0, items: [] })
  })

  it('counts only the days it is given, when it is given any (#4784)', async () => {
    const one = await repo.foodItemTotals(USER, '2026-11-01', '2026-11-30', ['2026-11-11'])
    expect(one.days).toBe(1)
    const byName = Object.fromEntries(one.items.map((i) => [i.name, i]))
    expect(byName['Test oats']).toMatchObject({ quantity: 1.5, logs: 1 })
    expect(byName['Test eggs']).toMatchObject({ quantity: 2, logs: 1 })
    // A listed day outside the window, or with no log, adds nothing; an empty list counts nothing.
    expect((await repo.foodItemTotals(USER, '2026-11-01', '2026-11-30', ['2026-11-10', '2026-10-01', '2026-11-20'])).days).toBe(1)
    expect(await repo.foodItemTotals(USER, '2026-11-01', '2026-11-30', [])).toEqual({ days: 0, items: [] })
    // Another account's day list never reaches its logs.
    expect(await repo.foodItemTotals(randomUUID(), '2026-11-01', '2026-11-30', ['2026-11-10'])).toEqual({ days: 0, items: [] })
  })
})
