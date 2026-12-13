/**
 * #4612 weekly reality check, real database. `GET /api/nutrition/counted-days` takes each day's
 * completeness from `foodLoggingCoverage` (check-in mark or meal-level completeness), the rule the
 * energy balance uses. The repository, coverage read and route are the real ones; only auth is faked.
 * Two made-up accounts; every row is removed afterwards. Runs only against a local Postgres.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'

vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const authUser = { id: '' }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: 'Australia/Brisbane' } }) }))

const url = process.env.DATABASE_URL
const canRun = !!url && ['localhost', '127.0.0.1', '::1', ''].includes(new URL(url).hostname)
const TZ = 'Australia/Brisbane'

describe.skipIf(!canRun)('counted-days completeness over a real database (#4612)', () => {
  const a = randomUUID()
  const b = randomUUID()
  const today = todayInTz(TZ)
  const mealLevel = shiftDateStr(today, -1) // completed by meal-level confirmation only
  const checkinOnly = shiftDateStr(today, -2) // completed by the evening check-in mark only
  const confirmedZero = shiftDateStr(today, -3) // confirmed complete with nothing eaten
  const untouched = shiftDateStr(today, -4) // nothing at all
  let pool: import('pg').Pool
  holdClockAtMiddayOf(today, TZ)

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    const slices = await import('@/lib/data/postgres/slices/meal-logging-statuses')
    const nutrition = await import('@/lib/data/postgres/slices/nutrition')
    for (const u of [a, b]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [u, `counted-days-${u}@example.invalid`, TZ])
    }
    const mealA = randomUUID()
    const mealB = randomUUID()
    await pool.query(`INSERT INTO meal_types (id, user_id, name, sort_order) VALUES ($1,$3,'First meal',0), ($2,$3,'Second meal',1)`, [mealA, mealB, a])
    const food = (await pool.query(
      `INSERT INTO food_items (user_id, name, calories, protein_g, source) VALUES ($1,'Sample 4612',1900,100,'manual') RETURNING id`, [a])).rows[0].id as string
    const db = client.getDb()
    // Meal-level: one meal logged and the other skipped, so every meal has an answer.
    await nutrition.createFoodLog(db, a, { date: mealLevel, mealTypeId: mealA, foodItemId: food, quantityMultiplier: 1 })
    await slices.setMealLoggingStatus(db, a, mealLevel, mealB, true, randomUUID())
    // Check-in only: food logged, no meal confirmation, the evening mark set.
    await nutrition.createFoodLog(db, a, { date: checkinOnly, mealTypeId: mealA, foodItemId: food, quantityMultiplier: 1 })
    await pool.query(`INSERT INTO day_checkins (user_id, log_date, phase, food_logging_completed_at) VALUES ($1,$2,'evening',now())`, [a, checkinOnly])
    // Confirmed zero: every meal is skipped, nothing recorded.
    await slices.setMealLoggingStatus(db, a, confirmedZero, mealA, true, randomUUID())
    await slices.setMealLoggingStatus(db, a, confirmedZero, mealB, true, randomUUID())
    // Account b is complete on a day a is not, with a number a must never see.
    await pool.query(`INSERT INTO day_checkins (user_id, log_date, phase, food_logging_completed_at) VALUES ($1,$2,'evening',now())`, [b, untouched])
  })
  afterAll(async () => {
    await pool?.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[a, b]])
    await pool?.end()
  })

  const read = async (user: string) => {
    authUser.id = user
    const { GET } = await import('@/app/api/nutrition/counted-days/route')
    const rows = (await (await GET(new Request('http://localhost/api/nutrition/counted-days?days=7'))).json()) as
      { date: string; calories: number | null; proteinG: number | null; foodLoggingComplete: boolean }[]
    return new Map(rows.map(r => [r.date, r]))
  }

  it('marks a day complete by meal-level confirmation alone', async () => {
    const day = (await read(a)).get(mealLevel)!
    expect(day.foodLoggingComplete).toBe(true)
    expect(day.calories).toBe(1900)
  })

  it('marks a day complete by the evening check-in alone', async () => {
    const day = (await read(a)).get(checkinOnly)!
    expect(day.foodLoggingComplete).toBe(true)
    expect(day.calories).toBe(1900)
  })

  it('counts a confirmed zero-intake day as logged at 0, not missing', async () => {
    const day = (await read(a)).get(confirmedZero)!
    expect(day).toMatchObject({ foodLoggingComplete: true, calories: 0, proteinG: 0 })
  })

  it('leaves an untouched day incomplete and a gap, and never shows another account’s completion', async () => {
    const day = (await read(a)).get(untouched)!
    expect(day).toMatchObject({ foodLoggingComplete: false, calories: null, proteinG: null })
    expect((await read(b)).get(untouched)).toMatchObject({ foodLoggingComplete: true })
    expect((await read(b)).get(mealLevel)).toMatchObject({ foodLoggingComplete: false, calories: null })
  })
})
