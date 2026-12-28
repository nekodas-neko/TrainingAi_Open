// #5287. `/api/assistant/nutrition/day` against a real Postgres: who gets in, that every refusal
// looks the same, and that the figures are the app's own. Skips cleanly without DATABASE_URL.
// Names and numbers are made up.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach, afterAll } from 'vitest'
import { NextRequest } from 'next/server'
import { OWN_TARGET_GOAL_TYPE } from '@trainingai/shared/nutrition/calorie-budget'
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { makeAccount, makeKey, raw } from '@/lib/assistant/__tests__/helpers'

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string; timezone: string } } }))
vi.mock('@/auth', () => ({ auth: async () => session.current }))

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-0000000528a1'
const OTHER = '00000000-0000-4000-8000-0000000528b2'
const ZONE = 'Australia/Brisbane'
const DAY = '2026-03-10'

type Answer = import('@/lib/assistant/nutrition-day').NutritionDayAnswer

const get = async (headers: Record<string, string>, query = `?date=${DAY}`) => {
  const { GET } = await import('@/app/api/assistant/nutrition/day/route')
  return GET(new NextRequest(`http://localhost/api/assistant/nutrition/day${query}`, { headers }))
}
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` })
const totalsKey = (userId = USER) => makeKey(userId, ['food_totals'])
const day = async (date = DAY, userId = USER): Promise<Answer> => {
  const res = await get(bearer((await totalsKey(userId)).key), `?date=${date}`)
  expect(res.status).toBe(200)
  await raw(`DELETE FROM assistant_keys WHERE user_id = $1`, [userId])
  return res.json()
}

async function mealType(userId: string) {
  const { rows: [m] } = await raw(`SELECT id FROM meal_types WHERE user_id = $1 LIMIT 1`, [userId])
  if (m) return m.id as string
  return (await raw(`INSERT INTO meal_types (user_id, name) VALUES ($1, 'Lunch') RETURNING id`, [userId])).rows[0].id as string
}

/** One logged serving. `fibre` null is a food with no fibre stored. */
async function eat(
  f: { kcal: number; protein?: number; carbs?: number; fat?: number; fibre?: number | null; date?: string; userId?: string; updatedAt?: string },
) {
  const userId = f.userId ?? USER
  const { rows: [item] } = await raw(
    `INSERT INTO food_items (user_id, name, calories, protein_g, carbs_g, fat_g, fiber_g, serving_size_g, source)
     VALUES ($1, 'Test Porridge', $2, $3, $4, $5, $6, 100, 'manual') RETURNING id`,
    [userId, f.kcal, f.protein ?? 0, f.carbs ?? 0, f.fat ?? 0, f.fibre ?? null])
  const { rows: [log] } = await raw(
    `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, updated_at)
     VALUES ($1, $2, $3, $4, coalesce($5::timestamptz, now())) RETURNING id`,
    [userId, f.date ?? DAY, await mealType(userId), item.id, f.updatedAt ?? null])
  return log.id as string
}

const workout = (startedAt: string, minutes: number) => raw(
  `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at)
   VALUES ($1, 'Made Up Day', $2, $2::timestamptz + make_interval(mins => $3))`, [USER, startedAt, minutes])

const weigh = (date = DAY, water: number | null = null) => raw(
  `INSERT INTO body_metrics (user_id, date, weight_kg, water_ml) VALUES ($1, $2, 70, $3)`, [USER, date, water])

const setTargets = () => raw(
  `INSERT INTO nutrition_targets (user_id, calories, protein_g, carbs_g, fat_g, fiber_g) VALUES ($1, 2000, 120, 220, 60, 30)`, [USER])

describe.skipIf(!canRun)('the nutrition-day read (#5287)', () => {
  beforeAll(async () => { await makeAccount(USER); await makeAccount(OTHER) })
  beforeEach(async () => {
    const { _resetRateLimitL1 } = await import('@/lib/rate-limit')
    _resetRateLimitL1()
    session.current = null
    for (const t of ['assistant_keys', 'food_logs', 'food_items', 'workout_sessions', 'body_metrics', 'nutrition_targets']) {
      await raw(`DELETE FROM ${t} WHERE user_id = ANY($1::uuid[])`, [[USER, OTHER]])
    }
    await raw(`UPDATE users SET is_active = true, timezone = $2, height_cm = 171, calorie_goal = NULL, calorie_goal_type = NULL
               WHERE id = ANY($1::uuid[])`, [[USER, OTHER], ZONE])
  })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
  afterAll(async () => { if (canRun) await raw(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[USER, OTHER]]) })

  it('answers every key that does not work byte for byte the same, and never redirects', async () => {
    const revoked = await totalsKey()
    await raw(`UPDATE assistant_keys SET revoked_at = now() WHERE id = $1`, [revoked.id])
    const expired = await totalsKey()
    await raw(`UPDATE assistant_keys SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE id = $1`, [expired.id])
    const ordinary = await makeKey(USER)
    const food = await makeKey(USER, ['food'])
    const off = await totalsKey(OTHER)
    await raw(`UPDATE users SET is_active = false WHERE id = $1`, [OTHER])
    const { newAssistantKey } = await import('@/lib/auth/assistant-key-hash')

    const answers = async (headers: Record<string, string>) => {
      const res = await get(headers)
      return { status: res.status, body: await res.text(), headers: [...res.headers].sort() }
    }
    const first = await answers({})
    expect(first.status).toBe(401)
    expect(first.headers.map(h => h[0])).not.toContain('location')
    expect(first.headers).toContainEqual(['cache-control', 'private, no-store'])
    expect(first.headers.filter(h => h[0].startsWith('access-control'))).toEqual([])
    // A session is not a way in.
    session.current = { user: { id: USER, timezone: ZONE } }
    for (const headers of [
      { Cookie: 'authjs.session-token=abc' }, { Authorization: 'Bearer nonsense' }, { Authorization: ordinary.key },
      bearer(newAssistantKey()), bearer(revoked.key), bearer(expired.key), bearer(off.key),
      bearer(ordinary.key), bearer(food.key),
    ]) expect(await answers(headers), JSON.stringify(headers)).toEqual(first)
    const route = await import('@/app/api/assistant/nutrition/day/route')
    expect(Object.keys(route)).toEqual(['GET'])
  })

  it('answers a full day with exactly the listed fields, and counts only this account', async () => {
    await weigh(DAY, 1750)
    await setTargets()
    await eat({ kcal: 600, protein: 40.26, carbs: 70, fat: 15, fibre: 8 })
    await eat({ kcal: 300, protein: 10, carbs: 30, fat: 5, fibre: null })
    await eat({ kcal: 999, protein: 99, fibre: 99, userId: OTHER })
    const { key, id } = await totalsKey()
    const lines: string[] = []
    vi.spyOn(console, 'info').mockImplementation(m => { lines.push(String(m)) })
    const res = await get(bearer(key))
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const a: Answer = await res.json()
    expect(Object.keys(a).sort()).toEqual(['date', 'extra', 'remaining', 'targets', 'timezone', 'totals', 'updated_at'])
    expect(a).toMatchObject({ date: DAY, timezone: ZONE, extra: { water_ml: 1750, exercise_kcal: null } })
    expect(a.totals).toEqual({ calories_kcal: 900, protein_g: 50.3, carbs_g: 100, fat_g: 20, fibre_g: 8 })
    expect(a.targets.fibre_g).toBe(30)
    expect(a.remaining.calories_kcal).toBe(a.targets.calories_kcal! - 900)
    expect(a.updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+10:00$/)
    expect(JSON.stringify(a)).not.toMatch(/Porridge|Lunch|Zelda|example\.com|1990|female|171/)

    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(new RegExp(`^\\[assistant\\] at=\\S+ tool=nutrition_day key=${id} ms=\\d+ ok=true$`))
    expect(lines[0]).not.toContain(DAY)
    const { rows: [row] } = await raw(`SELECT last_used_at FROM assistant_keys WHERE id = $1`, [id])
    expect(row.last_used_at).not.toBeNull()
  })

  it('gives the budget and intake the app gives for the same day', async () => {
    await weigh()
    await setTargets()
    await eat({ kcal: 850, protein: 40, carbs: 80, fat: 30 })
    await workout('2026-03-10T07:00:00+10:00', 45)
    const a = await day()
    session.current = { user: { id: USER, timezone: ZONE } }
    const { GET } = await import('@/app/api/nutrition/energy-balance/route')
    const app = await (await GET(new NextRequest(`http://localhost/api/nutrition/energy-balance?date=${DAY}`))).json()
    expect(app.degraded).toBeUndefined()
    expect(a.targets.calories_kcal).toBe(app.balance.budgetKcal)
    expect(a.totals.calories_kcal).toBe(app.balance.intakeKcal)
    expect([a.targets.protein_g, a.targets.carbs_g, a.targets.fat_g]).toEqual(
      [app.macroTargets.scaled.proteinG, app.macroTargets.scaled.carbsG, app.macroTargets.scaled.fatG])
    expect(a.extra.exercise_kcal).toBe(Math.round(app.activeBreakdown.workoutKcal + app.activeBreakdown.activityKcal))
  })

  it('grows the budget with movement', async () => {
    await weigh()
    await setTargets()
    await eat({ kcal: 500 })
    const before = await day()
    await workout('2026-03-10T07:00:00+10:00', 60)
    const after = await day()
    expect(before.extra.exercise_kcal).toBeNull()
    expect(after.extra.exercise_kcal).toBeGreaterThan(0)
    expect(after.targets.calories_kcal! - before.targets.calories_kcal!).toBe(after.extra.exercise_kcal)
    expect(after.remaining.calories_kcal).toBe(after.targets.calories_kcal! - 500)
  })

  it('uses the target the person set, and goes negative when over it', async () => {
    await weigh()
    await setTargets()
    await raw(`UPDATE users SET calorie_goal = 1800, calorie_goal_type = $2 WHERE id = $1`, [USER, OWN_TARGET_GOAL_TYPE])
    await eat({ kcal: 2100, protein: 200 })
    const a = await day()
    expect(a.targets.calories_kcal).toBe(1800)
    expect(a.remaining.calories_kcal).toBe(-300)
    expect(a.remaining.protein_g).toBeLessThan(0)
  })

  it('has no calorie target without a profile, never the stored goal, and keeps the stored macros', async () => {
    await weigh()
    await setTargets()
    await raw(`UPDATE users SET height_cm = NULL WHERE id = $1`, [USER])
    await eat({ kcal: 700 })
    const a = await day()
    expect(a.targets).toEqual({ calories_kcal: null, protein_g: 120, carbs_g: 220, fat_g: 60, fibre_g: 30 })
    expect(a.remaining.calories_kcal).toBeNull()
    expect(a.totals.calories_kcal).toBe(700)
    expect(a.degraded).toBeUndefined()
  })

  it('gives nulls for a day with nothing, and keeps the change time of a deleted log', async () => {
    const empty = await day()
    expect(empty.updated_at).toBeNull()
    expect(Object.values(empty.totals)).toEqual([null, null, null, null, null])
    const id = await eat({ kcal: 400, updatedAt: '2026-03-10T02:00:00Z' })
    expect((await day()).updated_at).toBe('2026-03-10T12:00:00+10:00')
    const { getRepository } = await import('@/lib/data')
    await (await getRepository()).deleteFoodLog(id, USER)
    const after = await day()
    expect(after.totals.calories_kcal).toBeNull()
    expect(Date.parse(after.updated_at!)).toBeGreaterThan(Date.parse('2026-03-10T02:00:00Z'))
  })

  it('moves updated_at by the server clock when a phone syncs a late log', async () => {
    await eat({ kcal: 300, updatedAt: '2026-03-10T02:00:00Z' })
    const { rows: [item] } = await raw(`SELECT id FROM food_items WHERE user_id = $1`, [USER])
    const { getRepository } = await import('@/lib/data')
    const before = Date.now()
    // Eaten long ago by the phone's clock, arriving now.
    await (await getRepository()).createFoodLog(USER, {
      date: DAY, mealTypeId: await mealType(USER), foodItemId: item.id, quantityMultiplier: 1,
      loggedAt: new Date('2026-03-10T01:00:00Z'),
    })
    expect(Date.parse((await day()).updated_at!)).toBeGreaterThan(before - 5_000)
  })

  it('takes today from the account zone either side of local midnight, and refuses a later or unreal date', async () => {
    await raw(`UPDATE users SET timezone = 'Australia/Sydney' WHERE id = $1`, [USER])
    const { key } = await totalsKey()
    const asked = async (query: string) => {
      const res = await get(bearer(key), query)
      return { status: res.status, body: await res.json() }
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    // 23:59 on 3 October in Sydney, then a minute past midnight.
    vi.setSystemTime(new Date('2026-10-03T13:59:00Z'))
    expect((await asked('')).body.date).toBe('2026-10-03')
    expect((await asked('?date=2026-10-04')).status).toBe(400)
    vi.setSystemTime(new Date('2026-10-03T14:01:00Z'))
    expect((await asked('?ignored=1')).body).toMatchObject({ date: '2026-10-04', timezone: 'Australia/Sydney' })
    expect((await asked('?date=2026/10/03')).body.date).toBe('2026-10-03')
    for (const bad of ['?date=2026-02-30', '?date=yesterday', '?date=', '?date=2026-10-05']) {
      const res = await asked(bad)
      expect(res.status, bad).toBe(400)
      expect(res.body.error, bad).toMatch(/^[A-Z].+\.$/)
    }
  })

  it('cuts a day at local midnight on the day daylight saving starts', async () => {
    await raw(`UPDATE users SET timezone = 'Australia/Sydney' WHERE id = $1`, [USER])
    await weigh('2026-10-01')
    // 4 October 2026 is 23 hours long: it starts at +10:00 and ends at +11:00.
    await workout('2026-10-03T23:30:00+10:00', 20)
    await workout('2026-10-05T00:30:00+11:00', 20)
    await eat({ kcal: 100, date: '2026-10-04', updatedAt: '2026-10-03T15:59:00Z' })
    expect((await day('2026-10-04')).extra.exercise_kcal).toBeNull()
    expect((await day('2026-10-04')).updated_at).toBe('2026-10-04T01:59:00+10:00')
    await workout('2026-10-04T23:30:00+11:00', 20)
    expect((await day('2026-10-04')).extra.exercise_kcal).toBeGreaterThan(0)
    await eat({ kcal: 100, date: '2026-10-04', updatedAt: '2026-10-03T16:01:00Z' })
    expect((await day('2026-10-04')).updated_at).toBe('2026-10-04T03:01:00+11:00')
  })

  it('allows ten a minute per key and thirty a minute per address', async () => {
    const keys = [await totalsKey(), await totalsKey(), await totalsKey(), await totalsKey()]
    const from = (key: string, ip: string) => ({ ...bearer(key), 'x-forwarded-for': ip })
    for (let i = 0; i < 10; i++) expect((await get(from(keys[0].key, `10.1.0.${i}`))).status).toBe(200)
    expect((await get(from(keys[0].key, '10.1.1.1'))).status).toBe(429)
    for (let i = 0; i < 30; i++) expect((await get({ 'x-forwarded-for': '10.2.2.2' })).status).toBe(401)
    expect((await get(from(keys[1].key, '10.2.2.2'))).status).toBe(429)
  })

  it('answers 503, not 401, when the key cannot be looked up', async () => {
    const { key } = await totalsKey()
    const { getRepository } = await import('@/lib/data')
    vi.spyOn(await getRepository(), 'findLiveAssistantKeyByHash').mockRejectedValue(new Error('made up'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await get(bearer(key))
    expect(res.status).toBe(503)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('records one fault for each failed read, outside the read-only scope, and none for a good answer', async () => {
    const { getRepository } = await import('@/lib/data')
    const { flushPendingReports } = await import('@/lib/observability')
    const repo = await getRepository()
    const PATH = '/api/assistant/nutrition/day'
    const recorded = async () => {
      await flushPendingReports()
      const { rows } = await raw(`SELECT message, stack FROM error_events WHERE url = $1 AND user_id = $2 ORDER BY message`, [PATH, USER])
      return rows as { message: string; stack: string | null }[]
    }
    await raw(`DELETE FROM error_events WHERE url = $1 AND user_id = $2`, [PATH, USER])
    const { key } = await totalsKey()
    expect((await get(bearer(key))).status).toBe(200)
    expect(await recorded()).toEqual([])

    vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = async () => { throw new Error('Failed query: select 1 params: made-up-secret') }
    // One read made by the route, and one the energy balance softens itself and only names.
    vi.spyOn(repo, 'getLatestFoodLogChange').mockImplementation(broken)
    vi.spyOn(repo, 'getBodyFatCalibration').mockImplementation(broken)
    const res = await get(bearer(key))
    expect((await res.json()).degraded).toEqual(['body fat', 'food changes'])
    const rows = await recorded()
    expect(rows.map(r => r.message)).toEqual([
      'nutrition day body fat read failed: non-error',
      'nutrition day food changes read failed: Error',
    ])
    expect(JSON.stringify(rows)).not.toContain('made-up-secret')
    await raw(`DELETE FROM error_events WHERE url = $1 AND user_id = $2`, [PATH, USER])
  })

  it('reads in a read-only scope', async () => {
    const { key } = await totalsKey()
    const { getRepository } = await import('@/lib/data')
    const repo = await getRepository()
    let code: unknown
    vi.spyOn(repo, 'getLatestFoodLogChange').mockImplementation(async () => {
      const { getPool } = await import('@/lib/data/postgres/client')
      await getPool().query(`UPDATE users SET steps_goal = 1 WHERE id = $1`, [USER]).catch(e => { code = e.code })
      return null
    })
    expect((await get(bearer(key))).status).toBe(200)
    expect(code).toBe('25006')
  })

  it('has a today that is a real day with no date given', async () => {
    const { key } = await totalsKey()
    const a: Answer = await (await get(bearer(key), '')).json()
    expect([todayInTz(ZONE), shiftDateStr(todayInTz(ZONE), -1)]).toContain(a.date)
  })
})
