import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { getRepository } from '@/lib/data'
import { countedNutritionByDay } from '@/lib/health/counted-nutrition'
import { call, makeAccount, makeKey, raw, toolNames } from './helpers'

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501a6'
const TZ = 'Australia/Brisbane'
const today = todayInTz(TZ)
const d = (back: number) => shiftDateStr(today, -back)
const at = (date: string, time: string) => new Date(`${date}T${time}:00+10:00`)

describe.skipIf(!canRun)('sleep, cardio and food tools', () => {
  let key: string

  beforeAll(async () => {
    await makeAccount(USER)
    const repo = await getRepository()
    for (const [back, hours, partial] of [[1, 8, false], [2, 3, true]] as const) {
      await raw(
        `INSERT INTO sleep_sessions (user_id, date, sleep_start, sleep_end, duration_hours, efficiency, partial_night_at)
         VALUES ($1, $2, $3, $4, $5, 90, $6)`,
        [USER, d(back), at(d(back), '00:00'), at(d(back), `0${hours}:00`), hours, partial ? new Date() : null])
    }
    await repo.upsertBodyMetrics(USER, [{ date: d(1), hrvMs: 55, restingHeartRate: 52, waterMl: 1500, steps: 4321 }], 'manual')
    await repo.saveDayCheckin(USER, {
      logDate: d(1), phase: 'morning', perceivedRecovery: 2, sleepQualityFeel: 2, soreMuscles: [], journal: 'Made up note',
      perceivedRecoveryTouched: true, sleepQualityFeelTouched: true,
    } as never)
    // Saved as pre-filled: nothing here was tapped. And one tapped answer to the older question.
    await raw(
      `INSERT INTO day_checkins (user_id, log_date, phase, perceived_recovery, sleep_quality_feel, perceived_recovery_touched,
         sleep_quality_feel_touched, vs_normal, vs_question, vs_normal_touched)
       VALUES ($1, $2, 'morning', 3, 3, false, false, 'same', 2, NULL), ($1, $3, 'morning', 3, 3, false, false, 'worse', 1, true)`,
      [USER, d(2), d(3)])
    await raw(
      `INSERT INTO activity_logs (user_id, date, activity_type, title, duration_min, distance_km, route_polyline, elevation_profile)
       VALUES ($1, $2, 'run', 'Loop past 1 Madeup Street', 30, 5, 'MADEUPPOLYLINE', '[{"distKm":0,"eleM":1}]')`,
      [USER, d(3)])
    const meal = await raw(`INSERT INTO meal_types (user_id, name, sort_order) VALUES ($1, 'Lunch', 0) RETURNING id`, [USER])
    const item = await repo.createFoodItem(USER, {
      name: 'Made up bowl', servingSizeG: 100, calories: 333, proteinG: 20.4, carbsG: 30, fatG: 10, source: 'manual',
    } as never)
    await repo.createFoodLog(USER, { date: d(1), mealTypeId: meal.rows[0].id, foodItemId: item.id, quantityMultiplier: 1.5 })
    await repo.upsertNutritionTargets(USER, { calories: 2000, proteinG: 120 } as never)
    const supplement = await repo.createSupplement(USER, {
      name: 'Madeup Powder', dose: '5 g', reminderEnabled: false, reminderTime: null, sortOrder: 0, active: true,
    })
    await repo.logSupplement(supplement.id, USER, d(1))
    key = (await makeKey(USER)).key
  })

  afterAll(async () => { await raw(`DELETE FROM users WHERE id = $1`, [USER]) })

  it('answers nights in local time, and leaves a partial night\'s hours out of an average', async () => {
    const { data } = await call(key, 'sleep_and_recovery')
    expect(data.records[0]).toMatchObject({
      date: d(1), sleep_hours: 8, hrv_ms: 55, resting_heart_rate_bpm: 52, partial_night: false,
      bed_at: `${d(1)}T00:00:00+10:00`,
    })
    expect(data.records[1]).toMatchObject({ date: d(2), sleep_hours: 3, partial_night: true })
    expect(data.missing_reasons.estimated_sleep_score).toBe('not recorded')

    const monthly = await call(key, 'sleep_and_recovery', { group: 'month' })
    for (const month of monthly.data.records) expect(month.sleep_hours).not.toBe(3)
  })

  it('gives the check-ins with their notes', async () => {
    const { data } = await call(key, 'sleep_and_recovery', { section: 'check_ins' })
    expect(data.days[0]).toMatchObject({ date: d(1), mood: null, morning: { recovery_1_best_5_worst: 2, note: 'Made up note' } })
  })

  it('reports only what was tapped, and names a comparison with yesterday as one', async () => {
    const { data } = await call(key, 'sleep_and_recovery', { section: 'check_ins' })
    expect(data.days[1].morning).toMatchObject({ recovery_1_best_5_worst: null, sleep_quality_1_best_5_worst: null, compared_with_usual: null })
    expect(data.days[2].morning).toMatchObject({ recovery_1_best_5_worst: null, compared_with_yesterday: 'worse' })
    expect(data.days[2].morning).not.toHaveProperty('compared_with_usual')
    expect(data.missing_reasons.recovery_1_best_5_worst).toBe('not answered')
  })

  it('gives activities with no title, route or elevation profile', async () => {
    const { data, text } = await call(key, 'cardio_history')
    expect(data.activities[0]).toMatchObject({ date: d(3), activity: 'run', distance_km: 5, duration_minutes: 30 })
    expect(text).not.toMatch(/madeup|polyline|title|eleM/i)
    const steps = await call(key, 'cardio_history', { section: 'steps' })
    expect(steps.data.records[0]).toEqual({ date: d(1), steps: 4321 })
  })

  it('totals a day of food as the app counts it, with water, targets and supplements', async () => {
    const app = (await countedNutritionByDay(await getRepository(), USER, d(1), d(1))).get(d(1))!
    const { data } = await call(key, 'nutrition_totals')
    expect(data.records).toEqual([{
      date: d(1), calories_kcal: app.calories, protein_g: app.proteinG, carbs_g: app.carbsG, fat_g: app.fatG, water_ml: 1500,
    }])
    expect(data.current_targets).toMatchObject({ calories_kcal: 2000, protein_g: 120 })
    const supplements = await call(key, 'nutrition_totals', { section: 'supplements' })
    expect(supplements.data.supplements[0]).toMatchObject({ name: 'Madeup Powder', days_taken_in_range: 1 })
    const weekly = await call(key, 'nutrition_totals', { group: 'week' })
    expect(weekly.data.records[0]).toMatchObject({ days_recorded: 1, calories_kcal: app.calories })
  })

  it('lists the foods of one day without their photos', async () => {
    const { data, text } = await call(key, 'nutrition_totals', { section: 'foods', date: d(1) })
    expect(data.foods).toEqual([expect.objectContaining({ meal: 'Lunch', food: 'Made up bowl', servings: 1.5 })])
    expect(text).not.toContain('image')
    expect((await call(key, 'nutrition_totals', { section: 'foods' })).data.foods).toEqual([])
    const ranged = await call(key, 'nutrition_totals', { section: 'foods', from: d(5) })
    expect(ranged).toMatchObject({ isError: true })
    expect(ranged.text).toContain('Give date')
    const dated = await call(key, 'nutrition_totals', { date: d(5) })
    expect(dated).toMatchObject({ isError: true })
    expect(dated.text).toContain('Give from and to')
  })

  it('lists only the tools of the areas a key has', async () => {
    expect(await toolNames((await makeKey(USER, ['food'])).key)).toEqual(['nutrition_totals', 'profile'])
    expect(await toolNames((await makeKey(USER, ['cardio'])).key)).toEqual(['cardio_history', 'profile'])
    expect(await toolNames((await makeKey(USER, ['sleep_recovery'])).key)).toEqual(['profile', 'sleep_and_recovery'])
  })
})
