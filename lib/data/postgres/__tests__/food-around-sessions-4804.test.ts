// #4804. The meals-around-training trial reads the food eaten around each session, rolled up. Real database; made-up account and foods.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const USER = randomUUID()
const OTHER = randomUUID()
const TZ = 'Australia/Brisbane'
const HOUR = 3_600_000
const LOOK = 12 * HOUR
const AFTER = 3 * HOUR

describe.skipIf(!canRun)('foodAroundSessions (#4804)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  let mealType: string
  let food: string
  let otherFood: string
  let otherMealType: string

  async function log(user: string, item: string, date: string, at: string, opts: { qty?: number; updatedAt?: string; deleted?: boolean } = {}) {
    await pool.query(
      `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, quantity_multiplier, logged_at, updated_at, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [user, date, user === USER ? mealType : otherMealType, item, opts.qty ?? 1, at, opts.updatedAt ?? at, opts.deleted ? at : null])
  }
  // Brisbane is UTC+10: local 07:00 on 12 Nov is 21:00Z on 11 Nov.
  const span = (startUtc: string, endUtc: string) => ({ startedAt: new Date(startUtc), endedAt: new Date(endUtc) })

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const u of [USER, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`, [u, `t4804-${u}@example.com`, TZ])
    }
    mealType = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Test meal') RETURNING id`, [USER])).rows[0].id
    food = (await pool.query(`INSERT INTO food_items (user_id, name, calories, protein_g, source) VALUES ($1, 'Test food', 100, 20, 'manual') RETURNING id`, [USER])).rows[0].id
    otherMealType = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Other meal') RETURNING id`, [OTHER])).rows[0].id
    otherFood = (await pool.query(`INSERT INTO food_items (user_id, name, calories, protein_g, source) VALUES ($1, 'Other food', 100, 50, 'manual') RETURNING id`, [OTHER])).rows[0].id
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query('DELETE FROM food_logs WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM food_items WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM meal_types WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [[USER, OTHER]])
  })

  it('gives minutes since the last food, minutes to the next, and protein in the 3 hours after, scaled by the quantity', async () => {
    // Session 12:00 to 13:00 local on 12 Nov (02:00Z to 03:00Z). Food at 10:30 (90 min before), 13:40 (40 min after) and 14:30 (90 min after, 2 serves).
    await log(USER, food, '2026-11-12', '2026-11-12T00:30:00Z')
    await log(USER, food, '2026-11-12', '2026-11-12T03:40:00Z')
    await log(USER, food, '2026-11-12', '2026-11-12T04:30:00Z', { qty: 2 })
    // 17:00 local is more than 3 hours after the end: not in the protein, though it is the 3rd food of the stretch.
    await log(USER, food, '2026-11-12', '2026-11-12T07:00:00Z')
    const [got] = await repo.foodAroundSessions(USER, [span('2026-11-12T02:00:00Z', '2026-11-12T03:00:00Z')], TZ, LOOK, AFTER)
    expect(got.minutesSinceFood).toBe(90)
    expect(got.minutesToFood).toBe(40)
    expect(got.proteinAfterG).toBe(60)
    expect(got.foodsAfter).toBe(2)
    expect(got.backfilled).toBe(0)
  })

  it('a food logged during the session is neither before nor after, and a session with no food after it has none', async () => {
    // Session 12:00 to 13:00 local on 20 Nov; only a food at 12:30 (during) and one 14 hours earlier.
    await log(USER, food, '2026-11-20', '2026-11-20T02:30:00Z')
    await log(USER, food, '2026-11-19', '2026-11-19T12:00:00Z') // 22:00 local on the 19th: 14 h before the start
    const [got] = await repo.foodAroundSessions(USER, [span('2026-11-20T02:00:00Z', '2026-11-20T03:00:00Z')], TZ, LOOK, AFTER)
    expect(got.minutesSinceFood).toBeNull()
    expect(got.minutesToFood).toBeNull()
    expect(got.proteinAfterG).toBe(0)
    expect(got.foodsAfter).toBe(0)
  })

  it('counts a backfilled food: its eaten time or last write on a later local day than its diary day', async () => {
    // Session 12:00 to 13:00 local on 25 Nov. A lunch for the 25th entered on the 26th: backfilled. A clean one at 13:30.
    await log(USER, food, '2026-11-25', '2026-11-25T03:30:00Z')
    await log(USER, food, '2026-11-25', '2026-11-25T04:30:00Z', { updatedAt: '2026-11-26T01:00:00Z' })
    const [got] = await repo.foodAroundSessions(USER, [span('2026-11-25T02:00:00Z', '2026-11-25T03:00:00Z')], TZ, LOOK, AFTER)
    expect(got.backfilled).toBe(1)
    expect(got.foodsAfter).toBe(2)
  })

  it('never reads a deleted log or another account’s food', async () => {
    await log(USER, food, '2026-12-02', '2026-12-02T03:30:00Z', { deleted: true })
    await log(OTHER, otherFood, '2026-12-02', '2026-12-02T03:20:00Z')
    const [got] = await repo.foodAroundSessions(USER, [span('2026-12-02T02:00:00Z', '2026-12-02T03:00:00Z')], TZ, LOOK, AFTER)
    expect(got).toEqual({ minutesSinceFood: null, minutesToFood: null, proteinAfterG: 0, foodsAfter: 0, backfilled: 0 })
  })

  it('answers each span in order, and nothing for none', async () => {
    expect(await repo.foodAroundSessions(USER, [], TZ, LOOK, AFTER)).toEqual([])
    const got = await repo.foodAroundSessions(USER, [span('2026-11-25T02:00:00Z', '2026-11-25T03:00:00Z'), span('2026-12-02T02:00:00Z', '2026-12-02T03:00:00Z')], TZ, LOOK, AFTER)
    expect(got[0].foodsAfter).toBe(2)
    expect(got[1].foodsAfter).toBe(0)
  })
})
