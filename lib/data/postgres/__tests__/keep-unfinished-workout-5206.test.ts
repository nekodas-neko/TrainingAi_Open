// #5206: deleting the only exercise of a workout that is not finished used to delete the workout, so
// the next exercise of the same workout was refused and its sets never reached the server. The row now
// stays; nothing reads it as a workout until it holds an exercise again, and finishing it empty removes
// it. Needs DATABASE_URL. Made-up names and numbers.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { randomUUID } from 'crypto'
import { todayInTz, dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const USER = '00000000-0000-4000-8000-000000520601'
const id = (n: number) => `00000000-0000-4000-8000-0000005206${String(n).padStart(2, '0')}`
const PROGRAM = id(10), SESSION = id(11), SET = id(12), PHASE = id(13)
const LIFT_A = 'Keep 5206 Press', LIFT_B = 'Keep 5206 Row'
const today = todayInTz(TZ)
const startedAt = new Date(`${today}T00:00:01+10:00`).getTime()
const from = dateStrMidnightInTz(shiftDateStr(today, -1), TZ)

describe.skipIf(!canRun)('a workout not finished survives losing its only exercise (#5206)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let log: typeof import('@trainingai/shared/workout/log-exercise').logExerciseFromPayload
  let finish: typeof import('@trainingai/shared/workout/complete-workout').completeWorkoutFromPayload
  let deleteLog: typeof import('@/lib/workout/exercise-log-edits').deleteExerciseLog
  let deleteWorkout: typeof import('@/lib/workout/delete-session-reconcile').deleteWorkoutSessionAndReconcile

  const payload = (ws: string, el: string, lift: string, kg: number) => ({
    sessionName: 'Keep Day', sessionId: SESSION, workoutSessionId: ws, exerciseLogId: el, setLogIds: [randomUUID()],
    exercise: lift, weights: [kg], sets: 1, reps: [5], localDate: today, workoutStartedAt: startedAt,
  })
  const logOne = (ws: string, lift: string, kg = 40) => {
    const el = randomUUID()
    return log(USER, payload(ws, el, lift, kg) as never, TZ).then(() => el)
  }
  const row = async (ws: string) => (await pool.query(
    `SELECT completed_at, deleted_at FROM workout_sessions WHERE id = $1`, [ws])).rows[0]
  const stats = async () => (await pool.query(
    `SELECT total_sessions AS sessions, total_volume_kg::float AS volume, total_sets AS sets FROM user_stats WHERE user_id = $1`, [USER])).rows[0]
  const phaseCounter = async () => (await pool.query(
    `SELECT sessions_in_phase AS n FROM session_periodization WHERE user_id = $1 AND program_session_id = $2`, [USER, SESSION])).rows[0].n

  /** Every read that could take the workout for a trained one. */
  async function readers(ws: string) {
    const [y, m] = today.split('-').map(Number)
    const day = today.replace(/-/g, '/')
    const calendar = await repo.getCalendarData(USER, y, m, TZ)
    return {
      history: (await repo.getDayLog(USER, day, TZ)).length,
      window: (await repo.getWorkoutSessionsFrom(USER, from)).length,
      detail: (await repo.getWorkoutSessionDetail(USER, ws)) ? 1 : 0,
      summaries: (await repo.getDaySessionSummaries(USER, day, TZ)).length,
      calendar: Object.keys(calendar.trainedDays).length + Object.keys(calendar.completedDays).length,
      streak: Object.keys((await repo.getRecentTrainedDays(USER, 7, TZ)).trainedDays).length + (await repo.listTrainedDayKeys(USER, TZ)).length,
      cycle: await repo.countSessionsSinceStart(USER, PROGRAM),
      cyclePerSession: (await repo.countAllSessionsSinceStart(USER, PROGRAM)).get(SESSION) ?? 0,
      phaseState: (await repo.getProgramPhaseState(USER, PROGRAM)).sessionCounts.get(SESSION) ?? 0,
      loads: (await repo.getSessionLoadsFrom(USER, from)).length,
      volumes: (await repo.getSessionVolumesFrom(USER, from)).length,
      recentOfType: (await repo.getRecentSessionsOfType(USER, SESSION, 5)).length,
      finished: await repo.countWorkoutSessions(USER),
      firstDate: (await repo.getFirstWorkoutDateForProgram(USER, [SESSION])) ? 1 : 0,
    }
  }
  const expectNothingTrained = async (ws: string) =>
    expect(Object.entries(await readers(ws)).filter(([, n]) => n !== 0)).toEqual([])

  beforeAll(async () => {
    pool = (await import('@/lib/data/postgres/client')).getPool()
    repo = await (await import('@/lib/data')).getRepository()
    log = (await import('@trainingai/shared/workout/log-exercise')).logExerciseFromPayload
    finish = (await import('@trainingai/shared/workout/complete-workout')).completeWorkoutFromPayload
    deleteLog = (await import('@/lib/workout/exercise-log-edits')).deleteExerciseLog
    deleteWorkout = (await import('@/lib/workout/delete-session-reconcile')).deleteWorkoutSessionAndReconcile
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, $2, 'x', $3, true)`,
      [USER, `keep-5206-${USER}@example.com`, TZ])
    await pool.query(`INSERT INTO phase_sets (id, user_id, name) VALUES ($1, $2, 'Keep 5206')`, [SET, USER])
    await pool.query(
      `INSERT INTO program_phases (id, phase_set_id, position, name, duration_cycles, phase_type)
       VALUES ($1, $2, 0, 'Build', 8, 'normal')`, [PHASE, SET])
    await pool.query(
      `INSERT INTO programs (id, user_id, name, is_active, phase_mode, phase_set_id, started_at)
       VALUES ($1, $2, 'Keep Block', true, 'automatic', $3, now() - interval '30 days')`, [PROGRAM, USER, SET])
    await pool.query(`INSERT INTO program_sessions (id, program_id, name, position) VALUES ($1, $2, 'Keep Day', 0)`, [SESSION, PROGRAM])
  })

  beforeEach(async () => {
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM user_stats WHERE user_id = $1`, [USER])
    await pool.query(`DELETE FROM session_periodization WHERE user_id = $1`, [USER])
    await pool.query(
      `INSERT INTO session_periodization (user_id, program_session_id, phase, sessions_in_phase, phase_started_at)
       VALUES ($1, $2, 'accumulation', 2, now() - interval '7 days')`, [USER, SESSION])
  })

  afterAll(async () => {
    if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  it('log, delete, log, finish: the second exercise is stored and the totals hold one workout', async () => {
    const ws = randomUUID()
    const a = await logOne(ws, LIFT_A)
    expect(await deleteLog(USER, a)).toEqual({ found: true, sessionDeleted: false })
    expect((await row(ws)).deleted_at).toBeNull()
    await expectNothingTrained(ws)
    expect(await stats()).toEqual({ sessions: 0, volume: 0, sets: 0 })

    await logOne(ws, LIFT_B, 30)
    await finish(USER, { workoutSessionId: ws })

    expect((await row(ws)).completed_at).not.toBeNull()
    expect(await stats()).toEqual({ sessions: 1, volume: 150, sets: 1 })
    expect(await readers(ws)).toMatchObject({ history: 1, window: 1, cycle: 1, finished: 1 })
  })

  it('log, delete, finish: the workout is removed and nothing counts it', async () => {
    const ws = randomUUID()
    await deleteLog(USER, await logOne(ws, LIFT_A))
    const done = await finish(USER, { workoutSessionId: ws })

    expect(done.alreadyCompleted).toBe(true)
    expect(await row(ws)).toMatchObject({ completed_at: null, deleted_at: expect.any(Date) })
    await expectNothingTrained(ws)
    expect(await stats()).toEqual({ sessions: 0, volume: 0, sets: 0 })
    expect(await phaseCounter()).toBe(2)
  })

  it('a finished workout that loses its only exercise is deleted as before', async () => {
    const ws = randomUUID()
    const a = await logOne(ws, LIFT_A)
    await finish(USER, { workoutSessionId: ws })
    expect(await deleteLog(USER, a)).toEqual({ found: true, sessionDeleted: true })
    expect((await row(ws)).deleted_at).not.toBeNull()
  })

  it('deleting the whole workout still wins: a later exercise of it is refused', async () => {
    const ws = randomUUID()
    await deleteLog(USER, await logOne(ws, LIFT_A))
    expect(await deleteWorkout(USER, ws)).toEqual({ deleted: true })
    await expect(logOne(ws, LIFT_B)).rejects.toThrow('Workout session not found')
  })

  it('two phones: one deletes the only exercise, the other’s next exercise and finish arrive', async () => {
    const ws = randomUUID(), a = randomUUID(), b = randomUUID()
    const push = (domain: string, body: Record<string, unknown>) =>
      repo.pushMutations(USER, [{ id: randomUUID(), domain, date: today, payload: body }] as never)

    expect((await push('workout_log', payload(ws, a, LIFT_A, 40))).errors).toEqual([])
    expect((await push('exercise_log_delete', { exerciseLogId: a })).errors).toEqual([])
    expect((await push('workout_log', payload(ws, b, LIFT_B, 30))).errors).toEqual([])
    expect((await push('complete_workout', { workoutSessionId: ws, completedAtMs: startedAt + 1000 })).errors).toEqual([])

    expect((await row(ws)).completed_at).not.toBeNull()
    expect(await stats()).toEqual({ sessions: 1, volume: 150, sets: 1 })
  })
})
