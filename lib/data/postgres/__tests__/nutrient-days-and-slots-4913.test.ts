// #4913. The nutrient-days trial reads per-day nutrient sums and per-slot calories. Real database; made-up accounts and foods.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const USER = randomUUID()
const OTHER = randomUUID()

describe.skipIf(!canRun)('nutrientDaysAndSlots (#4913)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  let morning: string
  let evening: string
  let oats: string
  let toast: string
  let otherFood: string

  async function log(user: string, meal: string, food: string, date: string, qty: number, deleted = false) {
    await pool.query(
      `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, quantity_multiplier, deleted_at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [user, date, meal, food, qty, deleted ? new Date().toISOString() : null])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const u of [USER, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`, [u, `t4913-${u}@example.com`])
    }
    morning = (await pool.query(`INSERT INTO meal_types (user_id, name, sort_order) VALUES ($1, 'Test morning', 0) RETURNING id`, [USER])).rows[0].id
    evening = (await pool.query(`INSERT INTO meal_types (user_id, name, sort_order) VALUES ($1, 'Test evening', 1) RETURNING id`, [USER])).rows[0].id
    oats = (await pool.query(`INSERT INTO food_items (user_id, name, calories, fiber_g, sugar_g, sodium_mg, sat_fat_g, source) VALUES ($1, 'Test oats', 100, 4, 1, 10, 0.5, 'manual') RETURNING id`, [USER])).rows[0].id
    toast = (await pool.query(`INSERT INTO food_items (user_id, name, calories, source) VALUES ($1, 'Test toast', 80, 'manual') RETURNING id`, [USER])).rows[0].id
    otherFood = (await pool.query(`INSERT INTO food_items (user_id, name, calories, fiber_g, source) VALUES ($1, 'Other food', 999, 50, 'manual') RETURNING id`, [OTHER])).rows[0].id
    await log(USER, morning, oats, '2026-11-10', 2)
    await log(USER, evening, toast, '2026-11-10', 1)
    await log(USER, morning, toast, '2026-11-11', 1) // no nutrient values at all
    await log(USER, morning, oats, '2026-11-12', 9, true) // deleted: ignored
    await log(USER, morning, oats, '2026-10-01', 1) // outside the window
    const otherMeal = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Other meal') RETURNING id`, [OTHER])).rows[0].id
    await log(OTHER, otherMeal, otherFood, '2026-11-10', 1)
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query('DELETE FROM food_logs WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM food_items WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM meal_types WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [[USER, OTHER]])
  })

  it('sums each nutrient times the quantity, counts the logs that had a value, and keeps none as null', async () => {
    const { days } = await repo.nutrientDaysAndSlots(USER, '2026-11-01', '2026-11-30')
    expect(days.map(d => d.date)).toEqual(['2026-11-10', '2026-11-11'])
    expect(days[0]).toMatchObject({ logs: 2, fibreG: 8, fibreLogs: 1, sugarG: 2, sodiumMg: 20, satFatG: 1, satFatLogs: 1 })
    expect(days[1]).toMatchObject({ logs: 1, fibreG: null, fibreLogs: 0, sugarG: null, sodiumMg: null, satFatG: null, satFatLogs: 0 })
  })

  it('sums calories per day and slot, from this account’s own slots and live logs only', async () => {
    const { slots } = await repo.nutrientDaysAndSlots(USER, '2026-11-01', '2026-11-30')
    const view = slots.map(s => `${s.date} ${s.name} ${s.kcal}`).sort()
    expect(view).toEqual(['2026-11-10 Test evening 80', '2026-11-10 Test morning 200', '2026-11-11 Test morning 80'])
  })

  it('leaves out a meal slot the person deleted, even with a live log in it (review of #4920)', async () => {
    const removed = (await pool.query(`INSERT INTO meal_types (user_id, name, sort_order, deleted_at) VALUES ($1, 'Removed slot', 2, now()) RETURNING id`, [USER])).rows[0].id
    await log(USER, removed, oats, '2026-11-20', 1)
    try {
      const { slots } = await repo.nutrientDaysAndSlots(USER, '2026-11-01', '2026-11-30')
      expect(slots.map(s => s.name)).not.toContain('Removed slot')
    } finally {
      await pool.query('DELETE FROM food_logs WHERE meal_type_id = $1', [removed])
      await pool.query('DELETE FROM meal_types WHERE id = $1', [removed])
    }
  })

  it('shows the other account nothing of it', async () => {
    const { days, slots } = await repo.nutrientDaysAndSlots(OTHER, '2026-11-01', '2026-11-30')
    expect(days).toHaveLength(1)
    expect(days[0]).toMatchObject({ fibreG: 50 })
    expect(slots.map(s => s.name)).toEqual(['Other meal'])
    expect(await repo.nutrientDaysAndSlots(randomUUID(), '2026-11-01', '2026-11-30')).toEqual({ days: [], slots: [] })
  })
})
