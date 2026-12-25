// #5206: a finish, a delete and a set upload of one workout must not cross. Each case holds the first
// writer's transaction open on a real Postgres, starts the second against it, then lets the first go.
// Needs DATABASE_URL. Made-up names and numbers.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { AsyncLocalStorage } from 'async_hooks'
import { randomUUID } from 'crypto'
import { Client } from 'pg'
import { todayInTz } from '@trainingai/shared/date-utils'
import { isRetryableWriteError } from '@trainingai/shared/sync/retryable-error'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const USER = '00000000-0000-4000-8000-000000520701'
const SESSION = '00000000-0000-4000-8000-000000520711', PROGRAM = '00000000-0000-4000-8000-000000520710'
const LIFT_A = 'Race 5206 Press', LIFT_B = 'Race 5206 Row'
const today = todayInTz(TZ)
const startedAt = new Date(`${today}T00:00:01+10:00`).getTime()

/** Holds one writer before the first statement matching `before` that follows one matching `after`. */
type Gate = { after?: RegExp; before: RegExp; armed: boolean; done: boolean; reached: () => void; release: Promise<void> }
const gate = new AsyncLocalStorage<Gate>()
const send = Client.prototype.query as unknown as (...args: unknown[]) => unknown
function gatedQuery(this: Client, ...args: unknown[]): unknown {
  const g = gate.getStore()
  if (!g || g.done) return send.apply(this, args)
  const first = args[0] as string | { text: string }
  const text = typeof first === 'string' ? first : first.text
  if (!g.armed || !g.before.test(text)) {
    if (g.after?.test(text)) g.armed = true
    return send.apply(this, args)
  }
  g.done = true
  g.reached()
  if (typeof args[args.length - 1] === 'function') { void g.release.then(() => send.apply(this, args)); return }
  return g.release.then(() => send.apply(this, args))
}
const COMMIT = /^\s*commit/i

describe.skipIf(!canRun)('a finish, a delete and a set upload of one workout (#5206)', () => {
  let pool: import('pg').Pool
  let watch: Client
  let log: typeof import('@trainingai/shared/workout/log-exercise').logExerciseFromPayload
  let finish: typeof import('@trainingai/shared/workout/complete-workout').completeWorkoutFromPayload
  let deleteLog: typeof import('@/lib/workout/exercise-log-edits').deleteExerciseLog
  let deleteWorkout: typeof import('@/lib/workout/delete-session-reconcile').deleteWorkoutSessionAndReconcile
  let lockWait: typeof import('@/lib/coach/lock-wait').lockWait
  let repo: import('@/lib/data/repository').WorkoutRepository

  const logOne = (ws: string, lift: string) => {
    const el = randomUUID()
    return log(USER, {
      sessionName: 'Race Day', sessionId: SESSION, workoutSessionId: ws, exerciseLogId: el, setLogIds: [randomUUID()],
      exercise: lift, weights: [40], sets: 1, reps: [5], localDate: today, workoutStartedAt: startedAt,
    } as never, TZ).then(() => el)
  }
  /** The set write on its own, as an upload that has already found or made its workout row reaches it. */
  const write = (ws: string) => repo.logExerciseAndSets(USER,
    { exerciseLogId: randomUUID(), workoutSessionId: ws, exerciseName: LIFT_B, muscleGroups: [], loggedAt: new Date() } as never,
    [{ id: randomUUID(), setNumber: 1, weightKg: 40, reps: 5, useFor1rm: true }] as never)
  /** A workout whose only exercise was deleted. */
  const emptied = async () => {
    const ws = randomUUID()
    await deleteLog(USER, await logOne(ws, LIFT_A))
    return ws
  }
  const state = async (ws: string) => (await pool.query(
    `SELECT completed_at IS NOT NULL AS finished, deleted_at IS NOT NULL AS deleted,
            (SELECT count(*)::int FROM exercise_logs el WHERE el.workout_session_id = ws.id AND el.deleted_at IS NULL) AS live
     FROM workout_sessions ws WHERE id = $1`, [ws])).rows[0] as { finished: boolean; deleted: boolean; live: number }

  type Held = { wait: () => Promise<string>; release: () => void }
  const settle = (p: Promise<unknown>) => p.then(() => 'ok', e => isRetryableWriteError(e) ? 'busy' : (e as Error).message)

  /** Starts `run` and returns once its transaction is held open at the gate. */
  async function hold(run: () => Promise<unknown>, before: RegExp, after?: RegExp): Promise<Held> {
    let reached!: () => void, release!: () => void
    const atGate = new Promise<true>(r => { reached = () => r(true) })
    const g: Gate = { after, before, armed: !after, done: false, reached: () => reached(), release: new Promise<void>(r => { release = r }) }
    const outcome = settle(gate.run(g, run))
    expect(await Promise.race([atGate, outcome])).toBe(true)
    return { wait: () => outcome, release }
  }

  /** Starts `run` against a held writer and returns once it is queued on a lock, or has answered. */
  async function against(run: () => Promise<unknown>): Promise<{ outcome: Promise<string> }> {
    let settled = false
    const outcome = settle(run()).finally(() => { settled = true })
    for (let i = 0; i < 300 && !settled; i++) {
      const { rows: [r] } = await watch.query(
        `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`)
      if (r.n > 0) break
      await new Promise(res => setTimeout(res, 10))
    }
    // Wrapped: a bare promise returned from here would be awaited, and it cannot settle before the release.
    return { outcome }
  }

  /** Holds `first`, starts `second` against it, lets `first` go, and returns both answers. */
  async function cross(first: () => Promise<unknown>, second: () => Promise<unknown>, before = COMMIT, after?: RegExp) {
    const held = await hold(first, before, after)
    const other = await against(second)
    held.release()
    return Promise.all([held.wait(), other.outcome])
  }

  beforeAll(async () => {
    Client.prototype.query = gatedQuery as never
    pool = (await import('@/lib/data/postgres/client')).getPool()
    watch = new Client({ connectionString: process.env.DATABASE_URL })
    await watch.connect()
    repo = await (await import('@/lib/data')).getRepository()
    log = (await import('@trainingai/shared/workout/log-exercise')).logExerciseFromPayload
    finish = (await import('@trainingai/shared/workout/complete-workout')).completeWorkoutFromPayload
    deleteLog = (await import('@/lib/workout/exercise-log-edits')).deleteExerciseLog
    deleteWorkout = (await import('@/lib/workout/delete-session-reconcile')).deleteWorkoutSessionAndReconcile
    lockWait = (await import('@/lib/coach/lock-wait')).lockWait
    await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone, is_active) VALUES ($1, $2, 'x', $3, true)`,
      [USER, `race-5206-${USER}@example.com`, TZ])
    await pool.query(`INSERT INTO programs (id, user_id, name, is_active) VALUES ($1, $2, 'Race Block', true)`, [PROGRAM, USER])
    await pool.query(`INSERT INTO program_sessions (id, program_id, name, position) VALUES ($1, $2, 'Race Day', 0)`, [SESSION, PROGRAM])
  })

  beforeEach(async () => {
    await pool.query(`DELETE FROM workout_sessions WHERE user_id = $1`, [USER])
  })

  afterAll(async () => {
    Client.prototype.query = send as never
    await watch?.end()
    if (canRun) await pool.query(`DELETE FROM users WHERE id = $1`, [USER])
  })

  it('a finish that arrives while a set upload of an emptied workout is open keeps the exercise', async () => {
    const ws = await emptied()
    expect(await cross(() => logOne(ws, LIFT_B), () => finish(USER, { workoutSessionId: ws }))).toEqual(['ok', 'ok'])
    expect(await state(ws)).toEqual({ finished: true, deleted: false, live: 1 })
  })

  it('a set upload that arrives between a finish deciding and writing does not leave the workout open', async () => {
    const ws = await emptied()
    const [finished, saved] = await cross(
      () => finish(USER, { workoutSessionId: ws }), () => logOne(ws, LIFT_B),
      /./, /update\s+"?workout_sessions"?[\s\S]*completed_at/i)
    expect(finished).toBe('ok')
    const after = await state(ws)
    expect(after.finished || after.deleted).toBe(true)
    if (saved === 'ok') expect(after).toEqual({ finished: true, deleted: false, live: 1 })
    else expect(saved).toBe('Workout session not found')
  })

  it('a finish that arrives while the last exercise is being deleted removes the workout', async () => {
    const ws = randomUUID()
    const a = await logOne(ws, LIFT_A)
    expect(await cross(() => deleteLog(USER, a), () => finish(USER, { workoutSessionId: ws }))).toEqual(['ok', 'ok'])
    expect(await state(ws)).toEqual({ finished: false, deleted: true, live: 0 })
  })

  it('a set upload that arrives while a finish is removing the workout is refused', async () => {
    const ws = await emptied()
    const answers = await cross(
      () => finish(USER, { workoutSessionId: ws }), () => write(ws),
      COMMIT, /update\s+"?workout_sessions"?\s+set\s+"?deleted_at/i)
    expect(answers).toEqual(['ok', 'Workout session not found'])
    expect(await state(ws)).toEqual({ finished: false, deleted: true, live: 0 })
  })

  it('a set upload that arrives while the whole workout is being deleted is refused', async () => {
    const ws = randomUUID()
    await logOne(ws, LIFT_A)
    const answers = await cross(() => deleteWorkout(USER, ws), () => write(ws))
    expect(answers).toEqual(['ok', 'Workout session not found'])
    expect(await state(ws)).toEqual({ finished: false, deleted: true, live: 0 })
  })

  it('a wait that runs out is a retryable busy answer, never "not found", and writes nothing', async () => {
    const was = lockWait.ms
    lockWait.ms = 200
    try {
      const ws = randomUUID()
      const a = await logOne(ws, LIFT_A)
      // A set upload holds the workout: the finish and the delete give up.
      const upload = await hold(() => logOne(ws, LIFT_B), COMMIT)
      expect(await settle(finish(USER, { workoutSessionId: ws }))).toBe('busy')
      expect(await settle(deleteLog(USER, a))).toBe('busy')
      upload.release()
      expect(await upload.wait()).toBe('ok')
      // A delete holds it: the upload gives up.
      const deleting = await hold(() => deleteLog(USER, a), COMMIT)
      expect(await settle(logOne(ws, LIFT_A))).toBe('busy')
      deleting.release()
      expect(await deleting.wait()).toBe('ok')
      expect(await state(ws)).toEqual({ finished: false, deleted: false, live: 1 })
    } finally {
      lockWait.ms = was
    }
  })
})
