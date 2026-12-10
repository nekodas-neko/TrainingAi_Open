// #4480 step 1. The past-day calorie budgets inside the achievements read took every workout since
// the first food log with its exercise and set rows, and a body-metrics row with every column, to use
// five fields of each. They now read those fields and nothing under them.
//
// Pinned here:
//   · the budget read touches no `exercise_logs` or `set_logs` row (fails on the full read);
//   · the narrow readers return what the full ones did, field for field, on a year of data with the
//     edge rows (no `completedAt`, paused, null RPE, a deleted session, a session with no exercise,
//     a deleted body row, a day with food and no workout);
//   · `pastDayCalorieBudgets` equals the same call built from the full readers, in a zone east and a
//     zone west of UTC. Nothing here is a scoring change.
//
// Runs only against a real local Postgres: skips without DATABASE_URL. All fixtures are made up.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { todayInTz, shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { calorieBudgetsByDay, budgetMetricsStart } from '@trainingai/shared/nutrition/day-budget'
import { ownTargetFromGoals } from '@trainingai/shared/nutrition/calorie-budget'
import type { FitnessGoal } from '@trainingai/shared/types/user'
import { budgetMovement } from '@/lib/health/oura-budget-activities'

const canRun = !!process.env.DATABASE_URL
const BIG = '00000000-0000-4000-8000-000000448001'
const SMALL = '00000000-0000-4000-8000-000000448002'
const ZONES = ['Australia/Brisbane', 'America/Los_Angeles']

describe.skipIf(!canRun)('achievements read less (#4480 step 1)', () => {
  let pool: import('pg').Pool
  let ach: typeof import('@/lib/achievements')
  let repo: Awaited<ReturnType<typeof import('@/lib/data').getRepository>>
  const today = todayInTz('Australia/Brisbane')
  const firstDay = shiftDateStr(today, -364)

  const seedUser = (id: string, email: string) => pool.query(
    `INSERT INTO users (id, email, password_hash, timezone, height_cm, date_of_birth, sex, fitness_goal, target_weight_kg)
     VALUES ($1,$2,'x','Australia/Brisbane',180,'1990-01-01','male','lose',75) ON CONFLICT (id) DO NOTHING`, [id, email])

  const eatDay = (id: string, day: string, mealType: string, foodItem: string) => pool.query(
    `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, logged_at) VALUES ($1,$2,$3,$4,$5)`,
    [id, day, mealType, foodItem, `${day}T02:00:00Z`])

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    ach = await import('@/lib/achievements')
    repo = await (await import('@/lib/data')).getRepository()
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [[BIG, SMALL]])
    await seedUser(BIG, 'ach-4480-big@example.com')
    await seedUser(SMALL, 'ach-4480-small@example.com')

    const mt = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1,'Lunch') RETURNING id`, [BIG])).rows[0].id
    const fi = (await pool.query(
      `INSERT INTO food_items (user_id, name, calories, source) VALUES ($1,'Test food',2300,'manual') RETURNING id`, [BIG])).rows[0].id
    // A year: food every day (the first food-log day is the span's first), a body row every day with
    // weight, a body-fat reading and steps, about 200 sessions of six exercises of four sets.
    await pool.query(
      `INSERT INTO food_logs (user_id, date, meal_type_id, food_item_id, logged_at)
       SELECT $1, to_char(d,'YYYY-MM-DD'), $2, $3, d + interval '2 hours' FROM generate_series($4::date, $5::date, '1 day') d`,
      [BIG, mt, fi, firstDay, today])
    await pool.query(
      `INSERT INTO body_metrics (user_id, date, weight_kg, body_fat_pct, steps, source_map)
       SELECT $1, d::date, 82 - (extract(epoch from d - $2::date)/86400)*0.01, 20 + (extract(doy from d)::int % 3) * 0.1,
              6000 + (extract(doy from d)::int % 7) * 500,
              CASE WHEN extract(doy from d)::int % 2 = 0 THEN '{"body_fat_pct":"scale"}'::jsonb ELSE NULL END
       FROM generate_series($2::date, $3::date, '1 day') d`, [BIG, firstDay, today])
    await pool.query(`UPDATE body_metrics SET deleted_at = now() WHERE user_id = $1 AND date = $2`, [BIG, shiftDateStr(today, -10)])
    await pool.query(
      `INSERT INTO workout_sessions (id, user_id, session_name, started_at, completed_at, session_rpe, paused_sec)
       SELECT gen_random_uuid(), $1, 'Session ' || n, $2::timestamptz + (n * interval '41 hours'),
              CASE WHEN n % 17 = 0 THEN NULL ELSE $2::timestamptz + (n * interval '41 hours') + interval '55 minutes' END,
              CASE WHEN n % 5 = 0 THEN NULL ELSE 5 + n % 5 END,
              CASE WHEN n % 7 = 0 THEN 300 ELSE NULL END
       FROM generate_series(0, 205) n WHERE $2::timestamptz + (n * interval '41 hours') < now()`,
      [BIG, `${firstDay}T00:30:00Z`])
    // One session with no exercise at all, and one removed workout that still carries exercises.
    await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at) VALUES ($1,'Empty', $2)`, [BIG, `${shiftDateStr(today, -3)}T01:00:00Z`])
    await pool.query(
      `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at, session_rpe, deleted_at)
       VALUES ($1,'Removed', $2, $3, 9, now())`,
      [BIG, `${shiftDateStr(today, -4)}T01:00:00Z`, `${shiftDateStr(today, -4)}T02:00:00Z`])
    await pool.query(
      `INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at, volume)
       SELECT id, 'Bench Press ' || e, started_at, 1000 FROM workout_sessions ws, generate_series(1,6) e
       WHERE ws.user_id = $1 AND ws.session_name <> 'Empty'`, [BIG])
    await pool.query(
      `INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps)
       SELECT id, s, 60, 8 FROM exercise_logs, generate_series(1,4) s
       WHERE workout_session_id IN (SELECT id FROM workout_sessions WHERE user_id = $1)`, [BIG])
    await pool.query(
      `INSERT INTO activity_logs (user_id, date, activity_type, title, duration_min)
       SELECT $1, d::date, 'run', 'Run', 30 FROM generate_series($2::date, $3::date, '9 days') d`, [BIG, firstDay, today])
    await pool.query(
      `INSERT INTO sleep_sessions (user_id, date, sleep_start, sleep_end, duration_hours)
       SELECT $1, d::date, d + interval '-1 hour', d + interval '7 hours', 8 FROM generate_series($2::date, $3::date, '1 day') d`,
      [BIG, firstDay, today])

    // The small user: 3 sessions with exercises and sets, and food logs on those days.
    const mt2 = (await pool.query(`INSERT INTO meal_types (user_id, name) VALUES ($1,'Lunch') RETURNING id`, [SMALL])).rows[0].id
    const fi2 = (await pool.query(
      `INSERT INTO food_items (user_id, name, calories, source) VALUES ($1,'Test food',2000,'manual') RETURNING id`, [SMALL])).rows[0].id
    for (const back of [1, 2, 3]) {
      const day = shiftDateStr(today, -back)
      await eatDay(SMALL, day, mt2, fi2)
      await pool.query(`INSERT INTO body_metrics (user_id, date, weight_kg) VALUES ($1,$2,80)`, [SMALL, day])
      const ws = (await pool.query(
        `INSERT INTO workout_sessions (user_id, session_name, started_at, completed_at, session_rpe) VALUES ($1,'Push',$2,$3,7) RETURNING id`,
        [SMALL, `${day}T01:00:00Z`, `${day}T01:50:00Z`])).rows[0].id
      for (let e = 1; e <= 2; e++) {
        const el = (await pool.query(
          `INSERT INTO exercise_logs (workout_session_id, exercise_name, logged_at, volume) VALUES ($1,$2,$3,500) RETURNING id`,
          [ws, `Row ${e}`, `${day}T01:10:00Z`])).rows[0].id
        for (let n = 1; n <= 3; n++) await pool.query(`INSERT INTO set_logs (exercise_log_id, set_number, weight_kg, reps) VALUES ($1,$2,50,10)`, [el, n])
      }
    }
  }, 120_000)

  afterAll(async () => {
    await pool?.query(`DELETE FROM users WHERE id = ANY($1)`, [[BIG, SMALL]])
  })

  it('reads no exercise_logs or set_logs row for the budget', async () => {
    const days = [1, 2, 3].map(b => shiftDateStr(today, -b))
    const seen: string[] = []
    const real = pool.query.bind(pool)
    const spy = vi.spyOn(pool, 'query').mockImplementation(((...args: unknown[]) => {
      const first = args[0] as string | { text?: string }
      seen.push(typeof first === 'string' ? first : first?.text ?? '')
      return (real as (...a: unknown[]) => unknown)(...args)
    }) as never)
    try {
      const out = await ach.pastDayCalorieBudgets(SMALL, 'Australia/Brisbane', days)
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.filter(q => /exercise_logs|set_logs/.test(q))).toEqual([])
      // The read did run to a value, so the empty-on-failure fallback is not what passed.
      expect([...out.values()].filter(v => v != null).length).toBe(3)
    } finally {
      spy.mockRestore()
    }
  })

  it.each(ZONES)('header read and narrow metrics equal the full reads on a year of data (%s)', async tz => {
    const from = dateStrMidnightInTz(firstDay, tz)
    const full = await repo.getWorkoutSessionsFrom(BIG, from)
    const head = await repo.getBudgetWorkoutsFrom(BIG, from)
    expect(head.length).toBeGreaterThan(150)
    expect(head).toEqual(full.map(w => ({
      id: w.id, startedAt: w.startedAt, completedAt: w.completedAt, sessionRpe: w.sessionRpe, pausedSec: w.pausedSec,
    })))
    // The edge rows are among them: no end, paused, no RPE, a session with no exercise; and the removed one is not.
    expect(head.some(w => w.completedAt == null)).toBe(true)
    expect(head.some(w => w.pausedSec != null)).toBe(true)
    expect(head.some(w => w.sessionRpe == null)).toBe(true)
    expect(full.some(w => w.exercises.length === 0)).toBe(true)
    expect(full.length).toBe(head.length)

    const start = budgetMetricsStart(firstDay)
    const bodyFull = await repo.listBodyMetrics(BIG, start, today)
    const bodyNarrow = await repo.listBudgetBodyMetrics(BIG, start, today)
    expect(bodyNarrow.length).toBeGreaterThan(300)
    expect(bodyNarrow).toEqual(bodyFull.map(m => ({
      date: m.date, weightKg: m.weightKg, bodyFatPct: m.bodyFatPct, bodyFatSource: m.bodyFatSource, steps: m.steps,
    })))
    expect(bodyNarrow.some(m => m.bodyFatSource === 'scale')).toBe(true)
    expect(bodyNarrow.some(m => m.date === shiftDateStr(today, -10))).toBe(false)
  })

  it.each(ZONES)('every past day\'s budget equals the one built from the full reads (%s)', async tz => {
    // Every food-logged day of the year, including the first, then the same call built from the full
    // reads exactly as the function read them before #4480.
    const days = Array.from({ length: 365 }, (_, i) => shiftDateStr(firstDay, i))
    const now = await ach.pastDayCalorieBudgets(BIG, tz, days)

    const sorted = [...days].sort()
    const first = sorted[0]; const last = sorted[sorted.length - 1]
    const [profile, goals, metrics, calibration, rmrs, workouts, activities] = await Promise.all([
      repo.getUserById(BIG), repo.getUserGoals(BIG),
      repo.listBodyMetrics(BIG, budgetMetricsStart(first), last),
      repo.getBodyFatCalibration(BIG).catch(() => null),
      repo.listMeasuredRmr(BIG).catch(() => []),
      repo.getWorkoutSessionsFrom(BIG, dateStrMidnightInTz(first, tz)),
      repo.listActivityLogs(BIG, first, last),
    ])
    const movement = await budgetMovement(repo, BIG, first, last, tz, { activityLogs: activities, sessions: workouts })
    const avgBpmBySession = await repo.getAvgBpmBySession(BIG, workouts.filter(w => w.completedAt != null).map(w => w.id))
    const before = calorieBudgetsByDay({
      days: sorted, tz, metrics, bodyFatCalibration: calibration, measuredRmrs: rmrs,
      heightCm: profile?.heightCm ?? null, dateOfBirth: profile?.dateOfBirth ?? null,
      sex: profile?.sex === 'male' || profile?.sex === 'female' ? profile.sex : null,
      goal: (profile?.fitnessGoal ?? null) as FitnessGoal | null,
      targetWeightKg: goals?.targetWeightKg ?? null, ownTargetKcal: ownTargetFromGoals(goals),
      workouts, avgBpmBySession, activities: [...movement.logs, ...movement.oura],
    })
    expect(now.size).toBe(365)
    expect([...now.values()].filter(v => v != null).length).toBeGreaterThan(300)
    expect(JSON.stringify([...now.entries()])).toBe(JSON.stringify([...before.entries()]))
  }, 60_000)
})
