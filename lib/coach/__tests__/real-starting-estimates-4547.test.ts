// #4547 — the Coach on a lost "typed starting 1RM" read, over a real Postgres: the context it is
// given (`readExerciseContext`), the "next weight" line, and the real preview and apply routes.
// Only the repository's one read, `getExerciseEstimates`, is made to throw (while `failing` is set);
// every other call goes straight to the real repository. No model is called.
//
// Runs only against a real Postgres (DATABASE_URL), as its siblings do. Made-up names and numbers.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { todayInTz } from '@trainingai/shared/date-utils'

const TZ = 'Australia/Brisbane'
const U = '00000000-0000-4000-8000-000000454701'
const PRESS = 'Starting Estimate Press 4547'
const authUser = { id: U }
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: authUser.id, timezone: TZ } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const lost = vi.hoisted(() => ({ failing: false, message: 'connection terminated unexpectedly' }))
vi.mock('@/lib/data', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/data')>()
  const wrap = <R extends object>(repo: R): R => new Proxy(repo, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => name === 'getExerciseEstimates' && lost.failing
        ? Promise.reject(new Error(lost.message))
        : (value as (...a: unknown[]) => unknown).apply(target, args)
    },
  })
  return { ...actual, getRepositoryAsync: async () => wrap(await actual.getRepositoryAsync()), getRepository: async () => wrap(await actual.getRepository()) }
})

const canRun = !!process.env.DATABASE_URL

describe.skipIf(!canRun)('the Coach on a lost starting 1RM read, real database (#4547)', () => {
  let pool: import('pg').Pool
  let exercise = ''
  let session = ''
  const today = todayInTz(TZ)
  const MIDDAY = new Date(`${today}T12:00:00+10:00`)

  const context = async () => {
    const client = await import('@/lib/data/postgres/client')
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    return (await import('@/lib/coach/context')).readExerciseContext(client.getDb(), repo, U, exercise, TZ, MIDDAY)
  }
  const setEstimate = async (kg: number | null) => {
    await pool.query(`DELETE FROM exercise_estimates WHERE user_id = $1`, [U])
    if (kg != null) await pool.query(`INSERT INTO exercise_estimates (user_id, exercise_name, estimated_1rm) VALUES ($1,$2,$3)`, [U, PRESS, kg])
  }

  holdClockAtMiddayOf(today, TZ)
  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3) ON CONFLICT (id) DO NOTHING`, [U, `coach-start-est-4547@example.com`, TZ])
    const program = (await pool.query(`INSERT INTO programs (user_id, name, phase_mode, is_active) VALUES ($1,'Start est','ai_dynamic',true) RETURNING id`, [U])).rows[0].id
    session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Upper',0) RETURNING id`, [program])).rows[0].id
    exercise = (await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role) VALUES ($1,$2,0,'primary') RETURNING id`, [session, PRESS])).rows[0].id
    // A record below the typed estimate: with the estimate unread the bar would come out lower (85 → 68.75 kg), not absent.
    await pool.query(`INSERT INTO personal_records (user_id, exercise_name, estimated_1rm) VALUES ($1,$2,85)`, [U, PRESS])
    const prescription = {
      phase: 'accumulation', phaseAction: 'stay', deload: false, reasoning: '', confidence: 1,
      estimatedSessionDurationMin: 40, weeklyVolumeContribution: {},
      exercises: [{ sessionExerciseId: exercise, name: PRESS, sets: 3, reps: 8, pct: 80, restSec: 90 }],
    }
    await pool.query(
      `INSERT INTO session_periodization (user_id, program_session_id, phase, prescription, prescription_status, baseline_complete)
       VALUES ($1,$2,'accumulation',$3,'accepted',true)`, [U, session, JSON.stringify(prescription)])
  })
  afterAll(async () => {
    await pool?.query(`DELETE FROM users WHERE id = $1`, [U])
  })
  beforeEach(async () => { lost.failing = false; await setEstimate(100) })

  it('healthy: the bar comes from the typed estimate, with no weightUnread key and no note', async () => {
    const { STARTING_ESTIMATES_UNREAD_NOTE } = await import('@/lib/coach/context')
    const ctx = await context()
    expect(ctx?.storedPlan?.weightKg).toBe(80)
    expect(ctx?.storedPlan).not.toHaveProperty('weightUnread')
    expect(ctx?.notes).not.toContain(STARTING_ESTIMATES_UNREAD_NOTE)
  })
  it('lost read: the weight is left out (null, not a lower number), flagged, and the note says why', async () => {
    const { STARTING_ESTIMATES_UNREAD_NOTE } = await import('@/lib/coach/context')
    lost.failing = true
    const ctx = await context()
    expect(ctx?.storedPlan?.weightKg).toBeNull()
    expect(ctx?.storedPlan?.weightUnread).toBe(true)
    expect(ctx?.storedPlan?.sets).toBe(3)
    expect(ctx?.notes).toContain(STARTING_ESTIMATES_UNREAD_NOTE)
  })
  it('a lost read is logged once for the lift context, with the cause scrubbed of its parameters', async () => {
    const { safeErrorText } = await import('@/lib/observability/scrub-params')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    lost.failing = true
    lost.message = 'Failed query: select "estimated_1rm" from "exercise_estimates" where "user_id" = $1\nparams: secret-param-4547'
    try {
      await context()
      const calls = warn.mock.calls.filter(call => String(call[0]).includes('for the lift context'))
      expect(calls).toHaveLength(1)
      expect(calls[0][1]).toBe(safeErrorText(new Error(lost.message)))
      expect(String(calls[0][1])).not.toContain('secret-param-4547')
    } finally {
      lost.message = 'connection terminated unexpectedly'
      warn.mockRestore()
    }
  })
  it('a lift with no typed estimate at all is not a lost read', async () => {
    const { STARTING_ESTIMATES_UNREAD_NOTE } = await import('@/lib/coach/context')
    await setEstimate(null)
    const ctx = await context()
    expect(ctx?.storedPlan).not.toHaveProperty('weightUnread')
    expect(ctx?.notes).not.toContain(STARTING_ESTIMATES_UNREAD_NOTE)
    expect(ctx?.storedPlan?.weightKg).toBe(68.75) // the record alone, as it always did
  })

  it('the "next weight" line says it could not be read on a lost read, and quotes the weight otherwise', async () => {
    const client = await import('@/lib/data/postgres/client')
    const repo = await (await import('@/lib/data')).getRepositoryAsync()
    const { liftLine } = await import('@/lib/coach/about')
    const target = (await (await import('@/lib/coach/domains/session-exercise')).loadTarget(client.getDb(), U, exercise))!
    expect(await liftLine(client.getDb(), repo, U, target, TZ, today)).toContain('80 kg')
    lost.failing = true
    expect(await liftLine(client.getDb(), repo, U, target, TZ, today)).toBe(`${PRESS} · next weight could not be read just now`)
  })

  describe('a lift change on a lost read, through the real routes', () => {
    const patch = { domain: 'lift_preference', changes: [{ id: 'c1', field: 'repRange', from: null, to: 'more_reps' }] }
    const prefRows = async () => Number((await pool.query(`SELECT count(*) FROM exercise_preferences WHERE user_id = $1`, [U])).rows[0].count)
    const post = async (route: 'preview' | 'apply') => {
      const body = route === 'preview' ? { ...patch, targetId: exercise } : { patch: { ...patch, targetId: exercise }, acceptedChangeIds: ['c1'] }
      const { POST } = route === 'preview' ? await import('@/app/api/coach/preview/route') : await import('@/app/api/coach/apply/route')
      return POST(new Request(`http://t/api/coach/${route}`, { method: 'POST', body: JSON.stringify(body) }))
    }
    it('preview is refused (its ordinary failure) and apply is the retryable busy answer, nothing written', async () => {
      const before = await prefRows()
      lost.failing = true
      const preview = await post('preview')
      expect(preview.status).toBe(500)
      const apply = await post('apply')
      expect(apply.status).toBe(409)
      expect(await apply.json()).toMatchObject({ busy: true })
      expect(await prefRows()).toBe(before)
    })
    it('healthy: the same preview is answered', async () => {
      const preview = await post('preview')
      expect(preview.status).toBe(200)
    })
  })
})
