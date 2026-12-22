// #4738. The last-meal trial needs the latest food eaten before sleep, not the latest per diary day.
// Real database; made-up account and foods.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const USER = randomUUID()
const OTHER = randomUUID()

describe.skipIf(!canRun)('latestMealInWindows (#4738)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  let mealType: string
  let foodItem: string
  const ids: string[] = []

  async function log(user: string, date: string, at: string, deleted = false) {
    const { rows } = await pool.query(
      `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, logged_at, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [user, date, mealType, foodItem, at, deleted ? at : null])
    ids.push(rows[0].id)
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const u of [USER, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', 'Australia/Brisbane') ON CONFLICT (id) DO NOTHING`, [u, `t4738-${u}@example.com`])
    }
    mealType = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Test meal') RETURNING id`, [USER])).rows[0].id
    foodItem = (await pool.query(`INSERT INTO food_items (user_id, name, calories, source) VALUES ($1, 'Test food', 100, 'manual') RETURNING id`, [USER])).rows[0].id
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query('DELETE FROM food_logs WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM food_items WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM meal_types WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [[USER, OTHER]])
  })

  it('finds the snack after midnight, not the earlier dinner or the later breakfast', async () => {
    // Brisbane is UTC+10. Sleep start 01:00 local on the 12th. Dinner 18:30 on the 11th's diary day; a snack
    // at 00:30 and breakfast at 07:30 on the 12th's diary day.
    await log(USER, '2026-11-11', '2026-11-11T08:30:00Z')
    await log(USER, '2026-11-12', '2026-11-11T14:30:00Z')
    await log(USER, '2026-11-12', '2026-11-11T21:30:00Z')
    const [got] = await repo.latestMealInWindows(USER, [{ from: new Date('2026-11-11T02:00:00Z'), to: new Date('2026-11-11T15:00:00Z') }])
    expect(got?.toISOString()).toBe('2026-11-11T14:30:00.000Z')
  })

  it('finds the dinner when a snack logged on the same diary day was eaten after sleep started', async () => {
    // Sleep 22:00 local on the 15th (12:00Z); dinner 18:30 local (08:30Z); snack 22:30 local (12:30Z).
    await log(USER, '2026-11-15', '2026-11-15T08:30:00Z')
    await log(USER, '2026-11-15', '2026-11-15T12:30:00Z')
    const [got] = await repo.latestMealInWindows(USER, [{ from: new Date('2026-11-15T02:00:00Z'), to: new Date('2026-11-15T12:00:00Z') }])
    expect(got?.toISOString()).toBe('2026-11-15T08:30:00.000Z')
  })

  it('ignores a deleted log that would otherwise be the latest, and another account', async () => {
    await log(USER, '2026-11-18', '2026-11-18T08:00:00Z')
    await log(USER, '2026-11-18', '2026-11-18T11:00:00Z', true)
    await log(OTHER, '2026-11-18', '2026-11-18T11:30:00Z')
    const [got] = await repo.latestMealInWindows(USER, [{ from: new Date('2026-11-18T02:00:00Z'), to: new Date('2026-11-18T12:00:00Z') }])
    expect(got?.toISOString()).toBe('2026-11-18T08:00:00.000Z')
  })

  it('answers each window on its own, with null where nothing was eaten', async () => {
    const got = await repo.latestMealInWindows(USER, [
      { from: new Date('2026-12-01T02:00:00Z'), to: new Date('2026-12-01T12:00:00Z') },
      { from: new Date('2026-11-18T02:00:00Z'), to: new Date('2026-11-18T12:00:00Z') },
    ])
    expect(got[0]).toBeNull()
    expect(got[1]?.toISOString()).toBe('2026-11-18T08:00:00.000Z')
    expect(await repo.latestMealInWindows(USER, [])).toEqual([])
  })
})
