// #4837. The "this meal's eaten time may be an estimate" rule is written once (`backfilledSql`) and the eating window,
// meals around training and foods before sessions all use it. Real database; made-up account and foods.
// One backfilled log and one live log, read through all three, must be called backfilled the same way by each.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const USER = randomUUID()
const TZ = 'Australia/Brisbane'
const HOUR = 3_600_000

describe.skipIf(!canRun)('the backfilled-meal rule is shared (#4837)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  let mealType: string
  let food: string
  let tombstoned: string
  let program: string
  let programSession: string

  async function log(item: string, at: string, updatedAt: string) {
    await pool.query(
      `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, logged_at, updated_at) VALUES ($1, '2026-11-12', $2, $3, $4, $5)`,
      [USER, mealType, item, at, updatedAt])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`, [USER, `t4837-${USER}@example.com`, TZ])
    mealType = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Test meal') RETURNING id`, [USER])).rows[0].id
    food = (await pool.query(`INSERT INTO food_items (user_id, name, calories, protein_g, carbs_g, serving_size_g, source) VALUES ($1, 'Test food', 100, 20, 30, 100, 'manual') RETURNING id`, [USER])).rows[0].id
    tombstoned = (await pool.query(`INSERT INTO food_items (user_id, name, calories, protein_g, carbs_g, serving_size_g, source, deleted_at) VALUES ($1, 'Merged food', 100, 10, 10, 100, 'manual', now()) RETURNING id`, [USER])).rows[0].id
    program = (await pool.query(`INSERT INTO programs (user_id, name) VALUES ($1, 'Test program') RETURNING id`, [USER])).rows[0].id
    programSession = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Test day', 0) RETURNING id`, [program])).rows[0].id
    // Workout 18:00 to 19:00 local on 12 Nov (08:00Z to 09:00Z).
    await pool.query(
      `INSERT INTO workout_sessions (user_id, session_id, session_name, started_at, completed_at) VALUES ($1, $2, 'Test day', '2026-11-12T08:00:00Z', '2026-11-12T09:00:00Z')`,
      [USER, programSession])
    // 16:00 local, written as eaten: live. 15:00 local, written the next morning (10:00 local on the 13th): backfilled.
    await log(food, '2026-11-12T06:00:00Z', '2026-11-12T06:00:00Z')
    await log(food, '2026-11-12T05:00:00Z', '2026-11-12T22:00:00Z')
    // 14:30 local, written as eaten, of a food merged away: still a meal eaten, and live.
    await log(tombstoned, '2026-11-12T04:30:00Z', '2026-11-12T04:30:00Z')
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query('DELETE FROM food_logs WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM workout_sessions WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM food_items WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM meal_types WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM program_sessions WHERE id = $1', [programSession])
    await pool.query('DELETE FROM programs WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM users WHERE id = $1', [USER])
  })

  it('calls the same one of three logs backfilled in the eating window, meals around training and foods before sessions', async () => {
    const [day] = await repo.eatingWindowDays(USER, '2026-11-12', '2026-11-12', TZ)
    expect(day.meals).toBe(3)
    expect(day.backfilled).toBe(1)

    const [around] = await repo.foodAroundSessions(USER, [{ startedAt: new Date('2026-11-12T08:00:00Z'), endedAt: new Date('2026-11-12T09:00:00Z') }], TZ, 12 * HOUR, 3 * HOUR)
    expect(around.backfilled).toBe(1)

    const before = await repo.foodsBeforeSessions(USER, programSession, new Date('2026-01-01T00:00:00Z'), 5, TZ, HOUR, 4 * HOUR)
    expect(before.logs.filter(l => l.backfilled)).toHaveLength(1)
    expect(before.logs.filter(l => !l.backfilled)).toHaveLength(2)
  })

  it('still counts a log of a merge-tombstoned food item, as the food-sources read does', async () => {
    const before = await repo.foodsBeforeSessions(USER, programSession, new Date('2026-01-01T00:00:00Z'), 5, TZ, HOUR, 4 * HOUR)
    expect(before.logs.map(l => l.name)).toContain('Merged food')
    const { items } = await repo.foodItemTotals(USER, '2026-11-12', '2026-11-12')
    expect(items.map(i => i.name)).toContain('Merged food')
  })
})
