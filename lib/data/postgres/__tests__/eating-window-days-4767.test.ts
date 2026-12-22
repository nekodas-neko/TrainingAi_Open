// #4767. The eating-window trial reads each diary day's first and last eaten time. Real database; made-up account and foods.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const USER = randomUUID()
const OTHER = randomUUID()
const TZ = 'Australia/Brisbane'

describe.skipIf(!canRun)('eatingWindowDays (#4767)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  let mealType: string
  let foodItem: string

  async function log(user: string, date: string, at: string, opts: { updatedAt?: string; deleted?: boolean } = {}) {
    await pool.query(
      `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, logged_at, updated_at, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [user, date, mealType, foodItem, at, opts.updatedAt ?? at, opts.deleted ? at : null])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const u of [USER, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`, [u, `t4767-${u}@example.com`, TZ])
    }
    mealType = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Test meal') RETURNING id`, [USER])).rows[0].id
    foodItem = (await pool.query(`INSERT INTO food_items (user_id, name, calories, source) VALUES ($1, 'Test food', 100, 'manual') RETURNING id`, [USER])).rows[0].id
    // Brisbane is UTC+10. Day 1: 07:30, 12:30, 19:00 local, written as eaten.
    await log(USER, '2026-11-11', '2026-11-10T21:30:00Z')
    await log(USER, '2026-11-11', '2026-11-11T02:30:00Z')
    await log(USER, '2026-11-11', '2026-11-11T09:00:00Z')
    // Day 2: a snack at 00:30 local on the 12th is the 12th's first food, not the 11th's last.
    await log(USER, '2026-11-12', '2026-11-11T14:30:00Z')
    await log(USER, '2026-11-12', '2026-11-12T09:30:00Z')
    // Day 3: a dinner entered the next morning (written on the 14th local) is backfilled; a deleted log is ignored.
    await log(USER, '2026-11-13', '2026-11-13T08:30:00Z', { updatedAt: '2026-11-13T22:00:00Z' })
    await log(USER, '2026-11-13', '2026-11-13T09:00:00Z', { deleted: true })
    // Day 4: eaten time on a different local day than the diary day.
    await log(USER, '2026-11-14', '2026-11-16T03:00:00Z')
    // Another account, same days.
    await log(OTHER, '2026-11-11', '2026-11-11T05:00:00Z')
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query('DELETE FROM food_logs WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM food_items WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM meal_types WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [[USER, OTHER]])
  })

  it('returns each day’s first and last eaten time, meals and backfilled count, for this account only', async () => {
    const rows = await repo.eatingWindowDays(USER, '2026-11-01', '2026-11-30', TZ)
    const by = Object.fromEntries(rows.map((r) => [r.date, r]))
    expect(Object.keys(by)).toEqual(['2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14'])
    expect(by['2026-11-11'].firstAt.toISOString()).toBe('2026-11-10T21:30:00.000Z')
    expect(by['2026-11-11'].lastAt.toISOString()).toBe('2026-11-11T09:00:00.000Z')
    expect([by['2026-11-11'].meals, by['2026-11-11'].backfilled]).toEqual([3, 0])
    // The 00:30 snack is on its own diary day.
    expect(by['2026-11-12'].firstAt.toISOString()).toBe('2026-11-11T14:30:00.000Z')
    expect([by['2026-11-12'].meals, by['2026-11-12'].backfilled]).toEqual([2, 0])
  })

  it('counts a meal written on a later local day, or eaten on another day, as backfilled, and skips a deleted log', async () => {
    const rows = await repo.eatingWindowDays(USER, '2026-11-13', '2026-11-14', TZ)
    expect(rows.map((r) => [r.date, r.meals, r.backfilled])).toEqual([['2026-11-13', 1, 1], ['2026-11-14', 1, 1]])
  })

  it('keeps to the range and never returns another account’s days', async () => {
    expect(await repo.eatingWindowDays(USER, '2026-11-12', '2026-11-12', TZ).then((r) => r.map((x) => x.date))).toEqual(['2026-11-12'])
    expect(await repo.eatingWindowDays(randomUUID(), '2026-11-01', '2026-11-30', TZ)).toEqual([])
  })
})
