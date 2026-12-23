// #5019: a key without the Body area is not given a figure the app works out from body weight.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { getRepository } from '@/lib/data'
import { call, makeAccount, makeKey, raw } from './helpers'

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501ad'
const LIFT = 'Madeup Bodyweight Row'
const d = (back: number) => shiftDateStr(todayInTz('Australia/Brisbane'), -back)

describe.skipIf(!canRun)('volume and calories without the Body area', () => {
  let without: string
  let withBody: string
  let library: string

  beforeAll(async () => {
    await makeAccount(USER)
    const entry = await raw(
      `INSERT INTO exercise_library (name, muscles, exercise_type, created_by) VALUES ($1, '[]', 'bodyweight', $2) RETURNING id`, [LIFT, USER])
    library = entry.rows[0].id
    const start = new Date(`${d(1)}T12:00:00+10:00`)
    const ws = await raw(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1, 'Pull', $2, $3) RETURNING id`,
      [USER, start, new Date(start.getTime() + 30 * 60_000)])
    const el = await raw(
      `INSERT INTO exercise_logs (workout_session_id, exercise_id, exercise_name, estimated_1rm, volume, muscle_groups, logged_at)
       VALUES ($1, $2, $3, 110, 325, ARRAY['Back'], $4) RETURNING id`, [ws.rows[0].id, library, LIFT, start])
    await raw(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1, 1, 0, 5)`, [el.rows[0].id])
    await raw(`INSERT INTO personal_records (user_id, exercise_name, estimated_1rm, achieved_at) VALUES ($1, $2, 110, $3)`, [USER, LIFT, start])
    const repo = await getRepository()
    await repo.saveActivityLog(USER, { date: d(1), activityType: 'run', title: 'Made up', durationMin: 30, caloriesBurned: 299 } as never)
    await raw(
      `INSERT INTO fitness_tests (user_id, test_type, date, vo2max_est, method) VALUES ($1, '6mwt', $2, 41.5, 'burr_2011')`, [USER, d(1)])
    without = (await makeKey(USER, ['training', 'cardio'])).key
    withBody = (await makeKey(USER, ['training', 'cardio', 'body'])).key
  })

  afterAll(async () => {
    await raw(`DELETE FROM users WHERE id = $1`, [USER])
    await raw(`DELETE FROM exercise_library WHERE id = $1`, [library])
  })

  const figures = async (key: string) => {
    const list = (await call(key, 'workouts')).data
    const one = (await call(key, 'workouts', { id: list.workouts[0].id })).data
    return {
      list: list.workouts[0].volume_kg,
      one: one.workout.volume_kg,
      exercise: one.workout.exercises[0].volume_kg,
      lift: (await call(key, 'lift_history', { lift: LIFT })).data.history[0].volume_kg,
      period: (await call(key, 'training_summary')).data.periods[0].volume_kg,
      calories: (await call(key, 'cardio_history')).data.activities[0].estimated_calories_kcal,
      vo2max: (await call(key, 'cardio_history', { section: 'fitness_tests' })).data.tests[0].estimated_vo2max_ml_per_kg_min,
    }
  }

  it('gives them to a key that reads Body', async () => {
    expect(await figures(withBody)).toEqual({ list: 325, one: 325, exercise: 325, lift: 325, period: 325, calories: 299, vo2max: 41.5 })
  })

  it('withholds each from a key that does not, and says why', async () => {
    expect(await figures(without)).toEqual({ list: null, one: null, exercise: null, lift: null, period: null, calories: null, vo2max: null })
    const { data } = await call(without, 'training_summary')
    expect(data.missing_reasons.volume_kg).toContain('body weight')
  })
})

describe.skipIf(!canRun)('a bodyweight lift whose log has no library link', () => {
  const OWNER = '00000000-0000-4000-8000-0000000501b2'
  const LISTED = 'Madeup Bodyweight Hold Row'
  let without: string

  /** One finished workout of one lift: ten reps, `weight` on each. */
  async function log(back: number, lift: string, weight: number, volume: number) {
    const start = new Date(`${d(back)}T12:00:00+10:00`)
    const ws = await raw(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1, 'Pull', $2, $3) RETURNING id`,
      [OWNER, start, new Date(start.getTime() + 30 * 60_000)])
    const el = await raw(
      `INSERT INTO exercise_logs (workout_session_id, exercise_name, volume, muscle_groups, logged_at) VALUES ($1, $2, $3, ARRAY['Back'], $4) RETURNING id`,
      [ws.rows[0].id, lift, volume, start])
    await raw(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1, 1, $2, 10)`, [el.rows[0].id, weight])
  }

  beforeAll(async () => {
    await makeAccount(OWNER)
    await raw(`INSERT INTO exercise_library (name, muscles, exercise_type, created_by) VALUES ($1, '[]', 'bodyweight', $2)`, [LISTED, OWNER])
    await log(1, LISTED.toUpperCase(), 0, 650)
    await log(40, 'Madeup Removed Bodyweight Lift', 5, 700)
    await log(80, 'Madeup Removed Barbell Lift', 60, 600)
    without = (await makeKey(OWNER, ['training'])).key
  })

  afterAll(async () => {
    await raw(`DELETE FROM users WHERE id = $1`, [OWNER])
    await raw(`DELETE FROM exercise_library WHERE name = $1`, [LISTED])
  })

  it('withholds its volume by name, or by the volume when the lift is gone from the library', async () => {
    const { workouts } = (await call(without, 'workouts')).data
    expect(workouts.map((w: { volume_kg: number | null }) => w.volume_kg)).toEqual([null, null, 600])
    const one = (await call(without, 'workouts', { id: workouts[0].id })).data.workout
    expect([one.volume_kg, one.exercises[0].volume_kg]).toEqual([null, null])
    const { periods } = (await call(without, 'training_summary')).data
    expect(periods.map((p: { volume_kg: number | null }) => p.volume_kg)).toEqual([null, null, 600])
    const lift = async (name: string) => (await call(without, 'lift_history', { lift: name })).data.history[0].volume_kg
    expect(await lift(LISTED.toUpperCase())).toBeNull()
    expect(await lift('Madeup Removed Bodyweight Lift')).toBeNull()
    expect(await lift('Madeup Removed Barbell Lift')).toBe(600)
  })
})
