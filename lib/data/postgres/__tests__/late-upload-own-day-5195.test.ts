// #5195: on an automatic program a workout uploaded a day late is judged by the day it was trained
// (`localDate`), not the day it arrives. Needs DATABASE_URL. Made-up names and numbers.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const USER = '00000000-0000-4000-8000-000000519501'
const id = (n: number) => `00000000-0000-4000-8000-0000005195${String(n).padStart(2, '0')}`
const PROGRAM = id(10), SESSION = id(11), SET = id(12), NORMAL = id(13), DELOAD = id(14)
const LIFT = 'Incline Bench Press'
const today = todayInTz(TZ)
const yesterday = shiftDateStr(today, -1)

describe.skipIf(!canRun)('a late upload is judged by its own day (#5195)', () => {
  let pool: import('pg').Pool
  let log: typeof import('@trainingai/shared/workout/log-exercise').logExerciseFromPayload

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    log = (await import('@trainingai/shared/workout/log-exercise')).logExerciseFromPayload
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, $2, 'x', $3, true)`,
      [USER, `late-5195-${USER}@example.com`, TZ])
    await pool.query(`INSERT INTO phase_sets (id, user_id, name) VALUES ($1, $2, 'Late 5195')`, [SET, USER])
    await pool.query(
      `INSERT INTO program_phases (id, phase_set_id, position, name, duration_cycles, phase_type)
       VALUES ($1, $3, 0, 'Build', 8, 'normal'), ($2, $3, 1, 'Ease', 1, 'deload')`, [NORMAL, DELOAD, SET])
    await pool.query(
      `INSERT INTO programs (id, user_id, name, is_active, phase_mode, phase_set_id, started_at)
       VALUES ($1, $2, 'Late Block', true, 'automatic', $3, now() - interval '30 days')`, [PROGRAM, USER, SET])
    await pool.query(`INSERT INTO program_sessions (id, program_id, name, position) VALUES ($1, $2, 'Late Push', 0)`, [SESSION, PROGRAM])
  })

  afterAll(async () => {
    if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  /** Uploads one set of a workout trained on `day` and returns what was stored for the workout. */
  async function upload(day: string, earlyWeekStart: string | null, extra: Record<string, unknown> = {}) {
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
    await pool.query(`UPDATE programs SET early_deload_week_start = $2 WHERE id = $1`, [PROGRAM, earlyWeekStart])
    await log(USER, {
      sessionName: 'Late Push', sessionId: SESSION, exercise: LIFT, weights: [50], sets: 1, reps: [5],
      localDate: day, workoutStartedAt: new Date(`${day.replace(/\//g, '-')}T12:00:00+10:00`).getTime(), ...extra,
    } as never, TZ)
    const { rows } = await pool.query(
      `SELECT is_early_deload AS early, phase_type AS type, phase_id AS phase FROM workout_sessions WHERE user_id = $1`, [USER])
    return rows[0]
  }

  it('the last day of an early week, uploaded the day after it, is still an early deload', async () => {
    // The week is the seven days from its start: yesterday is the seventh, today is outside it.
    expect(await upload(yesterday, shiftDateStr(today, -7))).toMatchObject({ early: true })
  })

  it('a full workout from the day before an early week, uploaded inside it, is not stored as early', async () => {
    expect(await upload(yesterday, today)).toMatchObject({ early: false, type: 'normal' })
  })

  it('a slash-written local date is read the same way', async () => {
    expect(await upload(yesterday.replace(/-/g, '/'), shiftDateStr(today, -7))).toMatchObject({ early: true })
  })

  it('a workout the person trained as a deload is stored as one, outside an early week too', async () => {
    expect(await upload(yesterday, null, { intensityMode: 'deload' })).toEqual({ early: false, type: 'deload', phase: NORMAL })
  })

  it('“full” from the phone leaves an early week’s day an early deload', async () => {
    // The native app sends "full" for an automatic program even when it showed the lighter week.
    expect(await upload(today, today, { intensityMode: 'full', wasOverride: false })).toMatchObject({ early: true })
  })

  // The web app sends a date with a time, and its replay of a stranded set an ISO stamp; the date parser
  // takes neither.
  it.each([
    ['date and time', `${yesterday.replace(/-/g, '/')} 12:05`],
    ['ISO stamp', `${yesterday}T02:05:00.000Z`],
  ])('the web app’s %s is read as its own day, with or without the workout’s start', async (_n, localDate) => {
    expect(await upload(yesterday, shiftDateStr(today, -7), { localDate })).toMatchObject({ early: true })
    expect(await upload(yesterday, shiftDateStr(today, -7), { localDate, workoutStartedAt: undefined })).toMatchObject({ early: true })
  })

  it('a workout with no local date is judged by today, as before', async () => {
    expect(await upload(today, today, { localDate: undefined, workoutStartedAt: undefined })).toMatchObject({ early: true })
  })
})
