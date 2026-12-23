import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { todayInTz, shiftDateStr, weekStartForDay } from '@trainingai/shared/date-utils'
import { call, makeAccount, makeKey, raw, toolNames } from './helpers'

const canRun = !!process.env.DATABASE_URL?.includes('localhost')
const USER = '00000000-0000-4000-8000-0000000501a5'
const OTHER = '00000000-0000-4000-8000-0000000501b5'
const TZ = 'Australia/Brisbane'
const today = todayInTz(TZ)
const d = (back: number) => shiftDateStr(today, -back)

/** A finished 40-minute workout at local midday with one lift of two sets. */
async function workout(userId: string, date: string, name: string, lift: string, kg: number, e1rm: number) {
  const start = new Date(`${date}T12:00:00+10:00`)
  const ws = await raw(
    `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at) VALUES ($1, $2, $3, $4) RETURNING id`,
    [userId, name, start, new Date(start.getTime() + 40 * 60_000)])
  const el = await raw(
    `INSERT INTO exercise_logs (workout_session_id, exercise_name, estimated_1rm, volume, muscle_groups, logged_at)
     VALUES ($1, $2, $3, $4, ARRAY['Quads'], $5) RETURNING id`, [ws.rows[0].id, lift, e1rm, kg * 10, start])
  for (const n of [1, 2]) {
    await raw(
      `INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps, rpe, rpe_source) VALUES ($1, $2, $3, 5, 8, 'expected')`,
      [el.rows[0].id, n, kg + n])
  }
  return ws.rows[0].id as string
}

describe.skipIf(!canRun)('training tools', () => {
  let key: string
  let latest: string
  let others: string

  beforeAll(async () => {
    await makeAccount(USER)
    await makeAccount(OTHER)
    latest = await workout(USER, d(1), 'Lower A', 'Madeup Squat', 80, 101.1)
    await workout(USER, d(30), 'Lower A', 'Madeup Squat', 70, 0)
    await workout(USER, d(500), 'Lower B', 'Madeup Lunge', 20, 30)
    others = await workout(OTHER, d(1), 'Someone else', 'Madeup Press', 40, 50)
    await raw(`INSERT INTO personal_records (user_id, exercise_name, estimated_1rm, achieved_at)
               VALUES ($1, 'Madeup Squat', 101.1, $2)`, [USER, new Date(`${d(1)}T12:00:00+10:00`)])
    const program = await raw(
      `INSERT INTO programs (user_id, name, is_active, training_goal) VALUES ($1, 'Made Up Block', true, 'strength') RETURNING id`, [USER])
    const session = await raw(
      `INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Lower A', 0) RETURNING id`, [program.rows[0].id])
    await raw(
      `INSERT INTO session_exercises (session_id, exercise_name, muscle_groups, position, exercise_role)
       VALUES ($1, 'Madeup Squat', ARRAY['Quads'], 0, 'primary')`, [session.rows[0].id])
    key = (await makeKey(USER)).key
  })

  afterAll(async () => { await raw(`DELETE FROM users WHERE id = ANY($1)`, [[USER, OTHER]]) })

  it('lists every workout back to the first, newest first, a page at a time', async () => {
    const first = await call(key, 'workouts', { limit: 2 })
    expect(first.data.workouts.map((w: { started_date: string }) => w.started_date)).toEqual([d(1), d(30)])
    expect(first.data.workouts[0]).toMatchObject({
      duration_minutes: 40, volume_kg: 800, exercises: [{ exercise: 'Madeup Squat', sets: 2 }],
    })
    const next = await call(key, 'workouts', { limit: 2, offset: first.data.page.next_offset })
    expect(next.data.workouts.map((w: { started_date: string }) => w.started_date)).toEqual([d(500)])
    expect(first.text).not.toContain('Someone else')
  })

  it('gives one workout in full, says an untouched RPE is a prediction, and refuses another account\'s', async () => {
    const { data } = await call(key, 'workouts', { id: latest })
    expect(data.workout.exercises[0]).toMatchObject({ estimated_one_rep_max_kg: 101 })
    expect(data.workout.exercises[0].sets[0]).toEqual({
      set_number: 1, weight_kg: 81, reps: 5, rpe: 8, rpe_is_the_apps_prediction: true,
    })
    const refused = await call(key, 'workouts', { id: others })
    expect(refused.isError).toBe(true)
    expect(refused.text).toBe('No workout with that id.')
  })

  it('gives one lift over time, with no estimate rather than 0 where the entry has none', async () => {
    const { data } = await call(key, 'lift_history', { lift: 'madeup squat' })
    expect(data.history.map((h: { estimated_one_rep_max_kg: number | null }) => h.estimated_one_rep_max_kg)).toEqual([101, null])
    expect(data.history[0].best_set).toEqual({ weight_kg: 82, reps: 5 })
    expect(data.record).toEqual({ date: d(1), estimated_one_rep_max_kg: 101 })
    expect(data.missing_reasons.estimated_one_rep_max_kg).toContain('no estimate')
  })

  it('lists the lifts logged, and none of another account\'s', async () => {
    const { data } = await call(key, 'lift_history')
    expect(data.lifts.map((l: { lift: string }) => l.lift)).toEqual(['Madeup Lunge', 'Madeup Squat'])
    expect((await call(key, 'lift_history', { lift: 'Madeup Press' })).isError).toBe(true)
  })

  it('totals whole weeks', async () => {
    const { data } = await call(key, 'training_summary')
    expect(data.periods).toHaveLength(3)
    expect(data.periods[0]).toMatchObject({
      period_start: weekStartForDay(d(1)), sessions: 1, sets: 2, rest_days_marked: 0, volume_kg: 800, training_minutes: 40,
      weighted_sets_by_muscle: { quads: 2 },
    })
    const months = await call(key, 'training_summary', { group: 'month', limit: 1 })
    expect(months.data.periods[0].period_start).toBe(`${d(1).slice(0, 7)}-01`)
    expect(months.data.page.has_more).toBe(true)
  })

  it('shows the current program', async () => {
    const { data } = await call(key, 'programs')
    expect(data.programs[0]).toMatchObject({
      name: 'Made Up Block', current: true,
      sessions: [{ name: 'Lower A', exercises: [{ exercise: 'Madeup Squat', set_scheme: null }] }],
    })
  })

  it('lists none of them for a key without the training area', async () => {
    const other = await makeKey(USER, ['body'])
    const names = await toolNames(other.key)
    for (const name of ['training_summary', 'workouts', 'lift_history', 'programs']) expect(names).not.toContain(name)
  })
})
