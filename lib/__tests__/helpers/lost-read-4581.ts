// Test helper (#4581): a small real-database world for the lost periodization-read tests. Made-up accounts,
// each with one program and one session; `loseRead` makes the repository's `getSessionPeriodization` reject
// (once, n times or always) while everything else runs for real. Call `lostReadWorld` inside a `describe`.
import { beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'

export const TZ = 'Australia/Brisbane'
/** A cause the outbox already holds (`isRetryableWriteError` accepts it through the cause chain). */
export const TRANSIENT = () => new Error('connection terminated unexpectedly')
/** A cause that fails the same way every time: a missing column after a bad deploy, a code bug. */
export const DETERMINISTIC = () => Object.assign(new Error('column "baseline_1rm" does not exist'), { code: '42703' })

export type Seed = {
  kind: 'ai_dynamic' | 'manual'
  state?: { phase: string; baselineComplete: boolean; prescriptionStatus?: string }
  /** Sessions in the program, each with the lifts named (default: one session 'Upper' with one lift). */
  lifts?: string[]
  /** Not the active program: it is stored, but another program of the same person is the active one. */
  inactive?: boolean
  /** Which user's active program this one sits beside (an inactive program is stored under that user). */
  of?: string
}

export function lostReadWorld<K extends string>(prefix: string, seeds: Record<K, Seed>, lift = 'Lost Read Bench 4581') {
  const names = Object.keys(seeds) as K[]
  const inFlight: Promise<unknown>[] = []
  const U = Object.fromEntries(names.map((n, i) => [n, `00000000-0000-4000-8000-${prefix}${String(i + 1).padStart(2, '0')}`])) as Record<K, string>
  const ALL = Object.values(U) as string[]
  const w = {
    U, LIFT: lift,
    pool: null as unknown as import('pg').Pool,
    repo: null as unknown as import('@/lib/data/repository').WorkoutRepository,
    core: null as unknown as typeof import('@trainingai/shared/workout/log-exercise-core'),
    done: null as unknown as typeof import('@trainingai/shared/workout/complete-workout-core'),
    prog: {} as Record<string, { program: string; session: string; exerciseIds: string[] }>,
    lost: null as null | ReturnType<typeof vi.spyOn>,
  }

  const seed = async (who: K) => {
    const s = seeds[who]
    const owner = U[(s.of ?? who) as K]
    const program = (await w.pool.query(
      `INSERT INTO programs (user_id, name, phase_mode, is_active, training_goal) VALUES ($1,'Lost read ' || $4,$2,$3,'strength') RETURNING id`,
      [owner, s.kind, !s.inactive, who])).rows[0].id
    const session = (await w.pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Upper',0) RETURNING id`, [program])).rows[0].id
    const exerciseIds: string[] = []
    for (const [i, name] of (s.lifts ?? [lift]).entries()) {
      exerciseIds.push((await w.pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role) VALUES ($1,$2,$3,'primary') RETURNING id`, [session, name, i])).rows[0].id)
    }
    if (s.state) {
      await w.pool.query(
        // The phase began a week ago: the tests hold the clock at local midday, and a phase begun at the database's
        // real "now" would be before or after a workout finished then depending on the hour the test runs.
        `INSERT INTO session_periodization (user_id, program_session_id, phase, baseline_complete, sessions_in_phase, prescription_status, phase_started_at) VALUES ($1,$2,$3,$4,0,COALESCE($5, 'none'), now() - interval '7 days')`,
        [owner, session, s.state.phase, s.state.baselineComplete, s.state.prescriptionStatus ?? null])
    }
    w.prog[who] = { program, session, exerciseIds }
  }

  beforeAll(async () => {
    const { getPool, ensureSchema } = await import('@/lib/data/postgres/client')
    await ensureSchema()
    w.pool = getPool()
    const { getRepository } = await import('@/lib/data')
    w.repo = await getRepository()
    // #4696: every repository call that returns a promise is kept, so `settle` can wait for the writes the finish and
    // the set start without the answer waiting on them (the baseline step, the counter). A fixed sleep guessed how long
    // they take, and under a loaded machine the check ran first.
    const proto = Object.getPrototypeOf(w.repo) as object
    for (const name of Object.getOwnPropertyNames(proto)) {
      const original = (w.repo as unknown as Record<string, unknown>)[name]
      if (name === 'constructor' || typeof original !== 'function') continue
      Object.defineProperty(w.repo, name, {
        configurable: true, writable: true,
        value: (...args: unknown[]) => {
          const result = (original as (...a: unknown[]) => unknown).apply(w.repo, args)
          if (result instanceof Promise) inFlight.push(result)
          return result
        },
      })
    }
    w.core = await import('@trainingai/shared/workout/log-exercise-core')
    w.done = await import('@trainingai/shared/workout/complete-workout-core')
  })
  afterAll(async () => { await w.pool?.query(`DELETE FROM users WHERE id = ANY($1)`, [ALL]) })
  beforeEach(async () => {
    await w.pool.query(`DELETE FROM users WHERE id = ANY($1)`, [ALL])
    for (const u of ALL) {
      await w.pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [u, `lost-read-4581-${u}@example.com`, TZ])
    }
    // Active programs first, so the one-active-program-per-person rule never sees two.
    for (const n of names.filter(x => !seeds[x].inactive)) await seed(n)
    for (const n of names.filter(x => seeds[x].inactive)) await seed(n)
  })
  afterEach(() => { w.lost?.mockRestore(); w.lost = null })

  /** After `skip` reads that run for real, the next `times` reads of the session state reject with `cause`; later ones run for real. */
  const loseRead = (times = 1, cause: () => Error = TRANSIENT, skip = 0) => {
    w.lost?.mockRestore()
    let left = times
    let pass = skip
    const real = w.repo.getSessionPeriodization.bind(w.repo)
    w.lost = vi.spyOn(w.repo, 'getSessionPeriodization').mockImplementation(((...a: Parameters<typeof real>) =>
      pass-- > 0 ? real(...a) : left-- > 0 ? Promise.reject(cause()) : real(...a)) as never)
    return w.lost
  }
  const heal = () => { w.lost?.mockRestore() }
  const reads = () => w.lost?.mock.calls.length ?? 0

  const now = () => Date.now()
  const payload = (who: K, over: Record<string, unknown> = {}) => ({
    sessionName: 'Upper', sessionId: w.prog[who].session, exercise: lift,
    workoutSessionId: crypto.randomUUID(), exerciseLogId: crypto.randomUUID(), setLogIds: [crypto.randomUUID()],
    weights: [80], sets: 1, reps: [8], workoutStartedAt: now() - 600_000, setEndTimes: [now() - 60_000],
    muscleGroups: ['chest'], ...over,
  })
  const log = (who: K, p: object) => w.core.logExerciseWithRepo(w.repo, U[who], p as never, TZ)
  const finish = (who: K, workoutSessionId: string) =>
    w.done.completeWorkoutWithRepo(w.repo, U[who], { workoutSessionId, completedAtMs: now() } as never)
  // The baseline step and the counter run after the answer: wait for every repository call started so far, and for
  // the ones those start in turn, until a turn of the event loop passes with nothing new.
  const settle = async () => {
    for (let round = 0; round < 50; round++) {
      await new Promise(r => setTimeout(r, 0))
      if (inFlight.length === 0) return
      await Promise.allSettled(inFlight.splice(0))
    }
  }

  // Every row the account owns, in every table that carries `user_id`, plus the exercise and set rows (which
  // hang off the workout session). The whole account, so "nothing stored" is not a list chosen by the test.
  const dump = async (who: K) => {
    const u = U[who]
    const tables = (await w.pool.query(`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'user_id' ORDER BY table_name`)).rows.map(r => r.table_name as string)
    const out: Record<string, unknown[]> = {}
    for (const t of tables) {
      if (t === 'users') continue
      const rows = (await w.pool.query(`SELECT to_jsonb(x) AS r FROM "${t}" x WHERE user_id = $1`, [u])).rows.map(r => r.r)
      if (rows.length) out[t] = rows
    }
    out.exercise_logs = (await w.pool.query(`SELECT to_jsonb(e) AS r FROM exercise_logs e JOIN workout_sessions w ON w.id = e.workout_session_id WHERE w.user_id = $1`, [u])).rows.map(r => r.r)
    out.set_logs = (await w.pool.query(`SELECT to_jsonb(s) AS r FROM set_logs s JOIN exercise_logs e ON e.id = s.exercise_log_id JOIN workout_sessions w ON w.id = e.workout_session_id WHERE w.user_id = $1`, [u])).rows.map(r => r.r)
    return out
  }
  // What was stored, without the ids and clock stamps that differ between two accounts by construction.
  const shape = async (who: K) => {
    const strip = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(strip)
      if (v && typeof v === 'object') {
        return Object.fromEntries(Object.entries(v as Record<string, unknown>)
          .filter(([k]) => !/(^id$|_id$|_at$|^created|^updated)/.test(k)).sort(([a], [b]) => a.localeCompare(b))
          // The anchors are keyed by the session-exercise id, which differs between two accounts by construction.
          .map(([k, x]) => [k, k === 'baseline_1rm' && x && typeof x === 'object' ? Object.values(x as object).map(v => JSON.stringify(v)).sort() : strip(x)]))
      }
      return v
    }
    const d = await dump(who)
    // Row order is not part of what was stored (two exercises of one workout come back in either order).
    const rows = Object.entries(d).filter(([k]) => !['programs', 'program_sessions', 'session_exercises'].includes(k))
      .map(([k, v]) => [k, (strip(v) as unknown[]).map(r => JSON.stringify(r)).sort().map(r => JSON.parse(r))])
    return Object.fromEntries(rows) as Record<string, unknown>
  }
  const phaseTypes = async (who: K) => (await w.pool.query(`SELECT phase_type FROM workout_sessions WHERE user_id = $1 ORDER BY started_at`, [U[who]])).rows
  const completedAt = async (workoutSessionId: string) => (await w.pool.query(`SELECT completed_at FROM workout_sessions WHERE id=$1`, [workoutSessionId])).rows[0]?.completed_at ?? null
  const count = async (who: K, t: 'workout_sessions' | 'exercise_logs') => t === 'workout_sessions'
    ? (await w.pool.query(`SELECT count(*)::int n FROM workout_sessions WHERE user_id=$1`, [U[who]])).rows[0].n
    : (await w.pool.query(`SELECT count(*)::int n FROM exercise_logs e JOIN workout_sessions w ON w.id=e.workout_session_id WHERE w.user_id=$1`, [U[who]])).rows[0].n
  const periodization = async (who: K) => (await w.pool.query(
    `SELECT phase, baseline_complete, sessions_in_phase, baseline_1rm, last_session_ran_prescription FROM session_periodization WHERE user_id=$1`, [U[who]])).rows[0]
  const userStats = async (who: K) => (await w.pool.query(`SELECT to_jsonb(x) - 'user_id' - 'updated_at' AS r FROM user_stats x WHERE user_id=$1`, [U[who]])).rows.map(r => r.r)

  /** How many statements `fn` sends to the database (the pool's and every checked-out client's). */
  const countQueries = async (fn: () => Promise<unknown>): Promise<number> => {
    const pg = await import('pg')
    const poolQ = vi.spyOn(pg.Pool.prototype, 'query')
    const clientQ = vi.spyOn(pg.Client.prototype, 'query')
    try {
      await fn()
      // The pool delegates to a client's query: count only the client level so nothing is counted twice.
      return clientQ.mock.calls.length
    } finally { poolQ.mockRestore(); clientQ.mockRestore() }
  }

  return Object.assign(w, { loseRead, heal, reads, payload, log, finish, settle, dump, shape, phaseTypes, completedAt, count, periodization, userStats, countQueries, names })
}
