// #4581 — a set logged, and a workout finished, while the session's periodization read is lost.
//
// `log-exercise-core` and `complete-workout-core` used to catch that read and carry on as if the session had
// no state. A baseline-week set was then stored as a normal one (`phase_type` null, the ordinary estimate
// formula, adherence counting it), and the session row it created carried that for every later set; a finish
// skipped the baseline step and stored the plan flag without the stored status. Now the write is refused
// with nothing stored, the outbox holds it and sends it again, and the retry stores what a write that never
// failed stores.
//
// Real Postgres, real adapter, made-up accounts. Only `getSessionPeriodization` is made to reject.
// Runs only when DATABASE_URL points at a scratch Postgres. No model call is involved.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { todayInTz } from '@trainingai/shared/date-utils'
import { isLostReadError } from '@trainingai/shared/errors'
import { isRetryableWriteError } from '@trainingai/shared/sync/retryable-error'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
import { reportServerError } from '@/lib/observability'
import { resetWithheldWriteReports } from '@/lib/health/withheld-write-report'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const DAY = todayInTz(TZ)
holdClockAtMiddayOf(DAY, TZ)

const U = {
  base: '00000000-0000-4000-8000-0000045810a1', // an AI-planned program in its baseline week
  ctrl: '00000000-0000-4000-8000-0000045810a2', // the same, never failed (the control)
  norm: '00000000-0000-4000-8000-0000045810a3', // AI-planned, a normal week
  normCtrl: '00000000-0000-4000-8000-0000045810a4',
  del: '00000000-0000-4000-8000-0000045810a5', // AI-planned, the stored phase is a deload
  delCtrl: '00000000-0000-4000-8000-0000045810a6',
  fixed: '00000000-0000-4000-8000-0000045810a7', // a manual program
}
type Who = keyof typeof U
const ALL = Object.values(U)
const LIFT = 'Lost Read Bench 4581'

describe.skipIf(!canRun)('a lost session-phase read refuses the write and stores nothing (#4581)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let core: typeof import('@trainingai/shared/workout/log-exercise-core')
  let done: typeof import('@trainingai/shared/workout/complete-workout-core')
  const prog: Record<string, { program: string; session: string }> = {}
  let lost: ReturnType<typeof vi.spyOn> | null = null

  const loseRead = (times = 1) => {
    let left = times
    const real = repo.getSessionPeriodization.bind(repo)
    lost = vi.spyOn(repo, 'getSessionPeriodization').mockImplementation(((...a: Parameters<typeof real>) =>
      left-- > 0 ? Promise.reject(new Error('connection terminated unexpectedly')) : real(...a)) as never)
  }

  const seed = async (who: Who, kind: 'ai_dynamic' | 'manual', state?: { phase: string; baselineComplete: boolean }) => {
    const u = U[who]
    const program = (await pool.query(`INSERT INTO programs (user_id, name, phase_mode, is_active, training_goal) VALUES ($1,'Lost read','${kind}',true,'strength') RETURNING id`, [u])).rows[0].id
    const session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Upper',0) RETURNING id`, [program])).rows[0].id
    await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role) VALUES ($1,$2,0,'primary')`, [session, LIFT])
    if (state) {
      await pool.query(
        `INSERT INTO session_periodization (user_id, program_session_id, phase, baseline_complete, sessions_in_phase) VALUES ($1,$2,$3,$4,0)`,
        [u, session, state.phase, state.baselineComplete])
    }
    prog[who] = { program, session }
  }

  beforeAll(async () => {
    const { getPool, ensureSchema } = await import('@/lib/data/postgres/client')
    await ensureSchema()
    pool = getPool()
    const { getRepository } = await import('@/lib/data')
    repo = await getRepository()
    core = await import('@trainingai/shared/workout/log-exercise-core')
    done = await import('@trainingai/shared/workout/complete-workout-core')
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = ANY($1)`, [ALL]) })

  beforeEach(async () => {
    resetWithheldWriteReports(); vi.mocked(reportServerError).mockClear()
    await pool.query(`DELETE FROM users WHERE id = ANY($1)`, [ALL])
    for (const u of ALL) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [u, `lost-read-4581-${u}@example.com`, TZ])
    }
    await seed('base', 'ai_dynamic', { phase: 'baseline', baselineComplete: false })
    await seed('ctrl', 'ai_dynamic', { phase: 'baseline', baselineComplete: false })
    await seed('norm', 'ai_dynamic', { phase: 'accumulation', baselineComplete: true })
    await seed('normCtrl', 'ai_dynamic', { phase: 'accumulation', baselineComplete: true })
    await seed('del', 'ai_dynamic', { phase: 'deload', baselineComplete: true })
    await seed('delCtrl', 'ai_dynamic', { phase: 'deload', baselineComplete: true })
    await seed('fixed', 'manual')
  })
  afterEach(() => { lost?.mockRestore(); lost = null })

  const NOW = () => Date.now()
  const payload = (who: Who, over: Record<string, unknown> = {}) => ({
    sessionName: 'Upper', sessionId: prog[who].session, exercise: LIFT,
    workoutSessionId: crypto.randomUUID(), exerciseLogId: crypto.randomUUID(), setLogIds: [crypto.randomUUID()],
    weights: [80], sets: 1, reps: [8], workoutStartedAt: NOW() - 600_000, setEndTimes: [NOW() - 60_000],
    muscleGroups: ['chest'], ...over,
  })
  const log = (who: Who, p: object) => core.logExerciseWithRepo(repo, U[who], p as never, TZ)

  // Every row the account owns, in every table that carries `user_id`, plus the exercise and set rows
  // (which hang off the workout session). The whole account, so "nothing stored" is not a list I chose.
  const dump = async (who: Who) => {
    const u = U[who]
    const tables = (await pool.query(`SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'user_id' ORDER BY table_name`)).rows.map(r => r.table_name as string)
    const out: Record<string, unknown[]> = {}
    for (const t of tables) {
      if (t === 'users') continue
      const rows = (await pool.query(`SELECT to_jsonb(x) AS r FROM "${t}" x WHERE user_id = $1`, [u])).rows.map(r => r.r)
      if (rows.length) out[t] = rows
    }
    out.exercise_logs = (await pool.query(`SELECT to_jsonb(e) AS r FROM exercise_logs e JOIN workout_sessions w ON w.id = e.workout_session_id WHERE w.user_id = $1`, [u])).rows.map(r => r.r)
    out.set_logs = (await pool.query(`SELECT to_jsonb(s) AS r FROM set_logs s JOIN exercise_logs e ON e.id = s.exercise_log_id JOIN workout_sessions w ON w.id = e.workout_session_id WHERE w.user_id = $1`, [u])).rows.map(r => r.r)
    return out
  }
  // What was stored, without the ids and clock stamps that differ between two accounts by construction.
  const shape = async (who: Who) => {
    const strip = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(strip)
      if (v && typeof v === 'object') {
        return Object.fromEntries(Object.entries(v as Record<string, unknown>)
          .filter(([k]) => !/(^id$|_id$|_at$|^created|^updated)/.test(k)).sort(([a], [b]) => a.localeCompare(b))
          // The anchors are keyed by the session-exercise id, which differs between two accounts by construction.
          .map(([k, x]) => [k, k === 'baseline_1rm' && x && typeof x === 'object' ? Object.values(x as object) : strip(x)]))
      }
      return v
    }
    const d = await dump(who)
    for (const k of ['exercise_logs', 'workout_sessions', 'set_logs', 'personal_records', 'session_periodization']) d[k] = (d[k] ?? [])
    return strip(Object.fromEntries(Object.entries(d).filter(([k]) => !['programs', 'program_sessions', 'session_exercises'].includes(k)).map(([k, v]) => [k, (v as { r?: unknown }[]).map(x => x)]))) as Record<string, unknown>
  }
  const sessionRows = async (who: Who) => (await pool.query(`SELECT phase_type FROM workout_sessions WHERE user_id = $1`, [U[who]])).rows
  const count = async (who: Who, t: 'workout_sessions' | 'exercise_logs') => t === 'workout_sessions'
    ? (await pool.query(`SELECT count(*)::int n FROM workout_sessions WHERE user_id=$1`, [U[who]])).rows[0].n
    : (await pool.query(`SELECT count(*)::int n FROM exercise_logs e JOIN workout_sessions w ON w.id=e.workout_session_id WHERE w.user_id=$1`, [U[who]])).rows[0].n

  describe('logging a set', () => {
    it.each([
      ['a baseline-week set', 'base', 'ctrl', 'baseline'],
      ['a normal-week set', 'norm', 'normCtrl', null],
      ['a set of a stored deload week, from a build that does not say how it was trained', 'del', 'delCtrl', 'deload'],
    ] as const)('%s: the lost read refuses, nothing changes, and the retry stores what a never-failed account stores', async (_n, who, control, phaseType) => {
      const p = payload(who)
      const before = await dump(who)
      loseRead()
      const err = await log(who, p).then(() => null, e => e)
      expect(isLostReadError(err)).toBe(true)
      expect(isRetryableWriteError(err)).toBe(true) // the outbox holds it: no attempt counted, never dead-lettered
      expect(await dump(who)).toEqual(before)
      lost?.mockRestore()

      await log(who, p) // the retry, healthy
      await log(control, payload(control, { sessionName: 'Upper', exercise: LIFT, weights: [80], reps: [8], setEndTimes: p.setEndTimes, workoutStartedAt: p.workoutStartedAt }))
      expect(await sessionRows(who)).toEqual([{ phase_type: phaseType }])
      const a = await shape(who); const b = await shape(control)
      expect(a).toEqual(b)
      expect((a.exercise_logs as unknown[]).length).toBe(1)
    })

    it('a retried log is stored once: the same write sent twice stores one session, one exercise, one set, the same values', async () => {
      const p = payload('base')
      await log('base', p)
      const first = await shape('base')
      await log('base', p)
      expect(await shape('base')).toEqual(first)
      expect(await count('base', 'workout_sessions')).toBe(1)
      expect(await count('base', 'exercise_logs')).toBe(1)
    })

    it('a log that says it was a deload does not read the state, so a lost read cannot refuse it', async () => {
      loseRead(Infinity)
      const p = payload('base', { intensityMode: 'deload' })
      await expect(log('base', p)).resolves.toBeTruthy()
      expect(lost).not.toBeNull()
      expect(lost!.mock.calls.length).toBe(0)
      expect(await sessionRows('base')).toEqual([{ phase_type: 'deload' }])
    })

    it('a fixed program never makes the read, so a failing read cannot touch it', async () => {
      loseRead(Infinity)
      await expect(log('fixed', payload('fixed', { sessionId: undefined }))).resolves.toBeTruthy()
      expect(lost!.mock.calls.length).toBe(0)
      expect(await count('fixed', 'exercise_logs')).toBe(1)
    })

    it('through the outbox push: a retryable answer, nothing stored, one report for the day, then the retry lands once', async () => {
      const p = payload('base')
      const mutation = { id: 'm-1', domain: 'workout_log', date: DAY, payload: p } as never
      const before = await dump('base')
      loseRead(3)
      const answers = []
      for (let i = 0; i < 3; i++) answers.push(await repo.pushMutations(U.base, [mutation]))
      for (const a of answers) {
        expect(a.processed).toBe(0)
        expect(a.errors).toHaveLength(1)
        expect(a.errors[0]).toMatchObject({ id: 'm-1', domain: 'workout_log', retryable: true })
      }
      expect(await dump('base')).toEqual(before)
      const reports = vi.mocked(reportServerError).mock.calls.filter(c => String((c[1] as { url?: string })?.url).includes('lost-read'))
      expect(reports).toHaveLength(1)

      const healthy = await repo.pushMutations(U.base, [mutation])
      expect(healthy).toMatchObject({ processed: 1, errors: [] })
      expect(await repo.pushMutations(U.base, [mutation])).toMatchObject({ processed: 1, errors: [] })
      expect(await count('base', 'exercise_logs')).toBe(1)
      expect(await sessionRows('base')).toEqual([{ phase_type: 'baseline' }])
    })
  })

  describe('finishing a workout', () => {
    // A workout logged healthy, then finished: the same for the account under test and its control.
    const logged = async (who: Who) => {
      const p = payload(who)
      await log(who, p)
      return p.workoutSessionId as string
    }
    const finish = (who: Who, workoutSessionId: string) =>
      done.completeWorkoutWithRepo(repo, U[who], { workoutSessionId, completedAtMs: NOW() } as never)
    const settle = () => new Promise(r => setTimeout(r, 400)) // the baseline step and the counter run after the answer

    it('a lost read refuses the finish with nothing stored; the retry stores what a never-failed account stores; sent twice it counts once', async () => {
      const ws = await logged('base'); const wsC = await logged('ctrl')
      const before = await dump('base')
      loseRead()
      const err = await finish('base', ws).then(() => null, e => e)
      expect(isLostReadError(err)).toBe(true)
      expect(isRetryableWriteError(err)).toBe(true)
      await settle()
      expect(await dump('base')).toEqual(before)
      expect((await pool.query(`SELECT completed_at FROM workout_sessions WHERE id=$1`, [ws])).rows[0].completed_at).toBeNull()
      lost?.mockRestore()

      await finish('base', ws); await finish('ctrl', wsC)
      await settle()
      const once = await shape('base')
      expect(once).toEqual(await shape('ctrl'))
      const sp = (await pool.query(`SELECT phase, baseline_complete, sessions_in_phase FROM session_periodization WHERE user_id=$1`, [U.base])).rows[0]
      expect(sp).toMatchObject({ phase: 'accumulation', baseline_complete: true }) // the baseline step ran
      await finish('base', ws); await settle()
      expect(await shape('base')).toEqual(once)
    })

    it('with the phone not saying which plan it trained, the plan flag comes from the stored status, on the retry too', async () => {
      await pool.query(`UPDATE session_periodization SET phase='accumulation', baseline_complete=true, prescription_status='accepted' WHERE user_id=$1`, [U.norm])
      await pool.query(`UPDATE session_periodization SET phase='accumulation', baseline_complete=true, prescription_status='accepted' WHERE user_id=$1`, [U.normCtrl])
      const ws = await logged('norm'); const wsC = await logged('normCtrl')
      loseRead()
      await expect(finish('norm', ws)).rejects.toSatisfy(isLostReadError)
      lost?.mockRestore()
      await finish('norm', ws); await finish('normCtrl', wsC)
      await settle()
      const flag = async (who: Who) => (await pool.query(`SELECT last_session_ran_prescription FROM session_periodization WHERE user_id=$1`, [U[who]])).rows[0].last_session_ran_prescription
      expect(await flag('norm')).toBe(true)
      expect(await flag('norm')).toBe(await flag('normCtrl'))
      expect(await shape('norm')).toEqual(await shape('normCtrl'))
    })

    it('a fixed program finishes even when the state read fails', async () => {
      const ws = await logged('fixed')
      loseRead(Infinity)
      await expect(finish('fixed', ws)).resolves.toMatchObject({ alreadyCompleted: false })
      expect((await pool.query(`SELECT completed_at FROM workout_sessions WHERE id=$1`, [ws])).rows[0].completed_at).not.toBeNull()
    })

    it('a workout already finished does not read the state at all', async () => {
      const ws = await logged('base')
      await finish('base', ws); await settle()
      loseRead(Infinity)
      await expect(finish('base', ws)).resolves.toMatchObject({ alreadyCompleted: true })
      expect(lost!.mock.calls.length).toBe(0)
    })

    it('through the outbox push: held, nothing stored, then the retry finishes it', async () => {
      const ws = await logged('base')
      const mutation = { id: 'c-1', domain: 'complete_workout', date: DAY, payload: { workoutSessionId: ws, completedAtMs: NOW() } } as never
      loseRead(2)
      for (let i = 0; i < 2; i++) {
        const a = await repo.pushMutations(U.base, [mutation])
        expect(a).toMatchObject({ processed: 0, errors: [{ id: 'c-1', domain: 'complete_workout', retryable: true }] })
      }
      expect((await pool.query(`SELECT completed_at FROM workout_sessions WHERE id=$1`, [ws])).rows[0].completed_at).toBeNull()
      expect(await repo.pushMutations(U.base, [mutation])).toMatchObject({ processed: 1, errors: [] })
      expect((await pool.query(`SELECT completed_at FROM workout_sessions WHERE id=$1`, [ws])).rows[0].completed_at).not.toBeNull()
      expect(vi.mocked(reportServerError).mock.calls.filter(c => String((c[1] as { url?: string })?.url).includes('lost-read'))).toHaveLength(1)
    })
  })
})
