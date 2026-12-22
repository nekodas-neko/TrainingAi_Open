// #4833. The what-I-ate-before-my-sessions trial reads the foods logged 1 to 4 hours before a program session's last workouts. Real database; made-up accounts and foods.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'

const canRun = !!process.env.DATABASE_URL
const USER = randomUUID()
const OTHER = randomUUID()
const TZ = 'Australia/Brisbane'
const HOUR = 3_600_000
const NEAR = HOUR
const FAR = 4 * HOUR

describe.skipIf(!canRun)('foodsBeforeSessions (#4833)', () => {
  let pool: import('pg').Pool
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  let mealType: string
  let food: string
  let otherFood: string
  let otherMealType: string
  let program: string
  let programSession: string
  let otherProgramSession: string
  const SINCE = new Date('2026-01-01T00:00:00Z')

  async function log(user: string, item: string, date: string, at: string, opts: { qty?: number; updatedAt?: string; deleted?: boolean } = {}) {
    await pool.query(
      `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, quantity_multiplier, logged_at, updated_at, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [user, date, user === USER ? mealType : otherMealType, item, opts.qty ?? 1, at, opts.updatedAt ?? at, opts.deleted ? at : null])
  }
  async function workout(user: string, sessionId: string, start: string, opts: { done?: boolean; deleted?: boolean } = {}) {
    const end = new Date(new Date(start).getTime() + HOUR).toISOString()
    await pool.query(
      `INSERT INTO workout_sessions (user_id, session_id, session_name, started_at, completed_at, deleted_at) VALUES ($1, $2, 'Test day', $3, $4, $5)`,
      [user, sessionId, start, opts.done === false ? null : end, opts.deleted ? start : null])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const u of [USER, OTHER]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`, [u, `t4833-${u}@example.com`, TZ])
    }
    mealType = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Test meal') RETURNING id`, [USER])).rows[0].id
    food = (await pool.query(`INSERT INTO food_items (user_id, name, calories, protein_g, carbs_g, serving_size_g, source) VALUES ($1, 'Test food', 100, 20, 30, 100, 'manual') RETURNING id`, [USER])).rows[0].id
    otherMealType = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Other meal') RETURNING id`, [OTHER])).rows[0].id
    otherFood = (await pool.query(`INSERT INTO food_items (user_id, name, calories, protein_g, source) VALUES ($1, 'Other food', 100, 50, 'manual') RETURNING id`, [OTHER])).rows[0].id
    program = (await pool.query(`INSERT INTO programs (user_id, name) VALUES ($1, 'Test program') RETURNING id`, [USER])).rows[0].id
    programSession = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Test day', 0) RETURNING id`, [program])).rows[0].id
    const otherProgram = (await pool.query(`INSERT INTO programs (user_id, name) VALUES ($1, 'Other program') RETURNING id`, [OTHER])).rows[0].id
    otherProgramSession = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Other day', 0) RETURNING id`, [otherProgram])).rows[0].id
  })

  afterAll(async () => {
    if (!canRun) return
    await pool.query('DELETE FROM food_logs WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM workout_sessions WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM food_items WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM meal_types WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM program_sessions WHERE id = ANY($1)', [[programSession, otherProgramSession]])
    await pool.query('DELETE FROM programs WHERE user_id = ANY($1)', [[USER, OTHER]])
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [[USER, OTHER]])
  })

  const ask = (id = programSession, user = USER) => repo.foodsBeforeSessions(user, id, SINCE, 5, TZ, NEAR, FAR)

  it('gives each food in the 1 to 4 hours before the start, with its minutes before, and none eaten after or too close', async () => {
    // Workout 18:00 local on 12 Nov (08:00Z). Food at 16:30 (90 min before, 2 serves), 14:30 (210 before), 17:30 (30 before: too close), 18:30 (after).
    await workout(USER, programSession, '2026-11-12T08:00:00Z')
    await log(USER, food, '2026-11-12', '2026-11-12T06:30:00Z', { qty: 2 })
    await log(USER, food, '2026-11-12', '2026-11-12T04:30:00Z')
    await log(USER, food, '2026-11-12', '2026-11-12T07:30:00Z')
    await log(USER, food, '2026-11-12', '2026-11-12T08:30:00Z')
    // 5 hours before: outside the window.
    await log(USER, food, '2026-11-12', '2026-11-12T03:00:00Z')
    const got = await ask()
    expect(got.workouts).toBe(1)
    expect(got.logs.map(l => [l.minutesBefore, l.quantity, l.backfilled]).sort()).toEqual([[210, 1, false], [90, 2, false]])
    expect(got.logs[0]).toMatchObject({ name: 'Test food', workout: 0, carbsG: 30, proteinG: 20 })
    expect(Object.keys(got.logs[0]).sort()).toEqual(['backfilled', 'brand', 'calories', 'carbsG', 'fatG', 'minutesBefore', 'name', 'proteinG', 'quantity', 'servingSizeG', 'workout'])
  })

  it('counts a workout with nothing in its window, flags a backfilled log, and numbers workouts newest first', async () => {
    // Newer workout on 20 Nov, 18:00 local, with a lunch for that day entered the next day (backfilled) at 15:00 local.
    await workout(USER, programSession, '2026-11-20T08:00:00Z')
    await log(USER, food, '2026-11-20', '2026-11-20T05:00:00Z', { updatedAt: '2026-11-21T01:00:00Z' })
    // An older one with nothing around it.
    await workout(USER, programSession, '2026-11-05T08:00:00Z')
    const got = await ask()
    expect(got.workouts).toBe(3)
    expect(got.logs.filter(l => l.workout === 0)).toEqual([expect.objectContaining({ backfilled: true, minutesBefore: 180 })])
    expect(got.logs.filter(l => l.workout === 1).every(l => !l.backfilled)).toBe(true)
    expect(got.logs.some(l => l.workout === 2)).toBe(false)
  })

  it('reads this user’s finished, live workouts of the named session only, the last five, on or after the cut-off', async () => {
    await workout(USER, programSession, '2026-11-25T08:00:00Z', { done: false })
    await workout(USER, programSession, '2026-11-26T08:00:00Z', { deleted: true })
    await workout(OTHER, otherProgramSession, '2026-11-27T08:00:00Z')
    expect((await ask()).workouts).toBe(3)
    expect((await repo.foodsBeforeSessions(USER, programSession, new Date('2026-11-10T00:00:00Z'), 5, TZ, NEAR, FAR)).workouts).toBe(2)
    for (let i = 0; i < 4; i += 1) await workout(USER, programSession, `2026-10-0${i + 1}T08:00:00Z`)
    expect((await ask()).workouts).toBe(5)
  })

  it('never reads a deleted log, another account’s food, or another account’s program session', async () => {
    await log(USER, food, '2026-11-12', '2026-11-12T06:00:00Z', { deleted: true })
    await log(OTHER, otherFood, '2026-11-12', '2026-11-12T06:10:00Z')
    const mine = await ask()
    expect(mine.logs.some(l => l.name === 'Other food')).toBe(false)
    expect(mine.logs.filter(l => l.workout === 2 && l.minutesBefore === 120)).toEqual([])
    // Account A naming account B's program session finds no workout, and so no food.
    expect(await ask(otherProgramSession, USER)).toEqual({ workouts: 0, logs: [] })
    // And B reading its own sees only its own food.
    await log(OTHER, otherFood, '2026-11-27', '2026-11-27T06:00:00Z')
    const theirs = await ask(otherProgramSession, OTHER)
    expect(theirs.workouts).toBe(1)
    expect(theirs.logs.map(l => l.name)).toEqual(['Other food'])
    // B naming A's session sees nothing of A's.
    expect(await ask(programSession, OTHER)).toEqual({ workouts: 0, logs: [] })
  })
})
