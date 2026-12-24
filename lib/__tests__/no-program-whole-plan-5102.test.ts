// #5102: the whole plan a person gets is the same with an empty workout in their history as without it.
// Two made-up people with the same program and history, one of whom also did an empty workout with far
// heavier sets; the real routes are read for both and compared. Needs Postgres; no model is reachable.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { LogExercisePayloadSchema } from '@trainingai/shared/workout/log-payload'
import { loadLiftPreferences } from '@trainingai/shared/ai-periodization/lift-preference-read'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const WITH = '00000000-0000-4000-8000-0000000510a1'
const WITHOUT = '00000000-0000-4000-8000-0000000510a2'
// Logged in the program and in the empty workout; in the empty workout only, with a typed weight; and
// in the empty workout only, with nothing else.
const BOTH = 'P5102 Press'
const TYPED = 'P5102 Row'
const NEW = 'P5102 Curl'

const who = vi.hoisted(() => ({ id: '' }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: who.id, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('ai', async importOriginal => ({
  ...await importOriginal<typeof import('ai')>(),
  generateText: () => { throw new Error('no model call in a test') },
  generateObject: () => { throw new Error('no model call in a test') },
}))

describe.skipIf(!canRun)('the plan with and without an empty workout (#5102)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  const made = new Map<string, { sessionId: string }>()

  async function log(user: string, exercise: string, weight: number, daysAgo: number, where: { sessionId?: string; noProgram?: boolean; plannedWeights?: number[] }) {
    const { logExerciseWithRepo } = await import('@trainingai/shared/workout/log-exercise-core')
    const at = Date.now() - daysAgo * 86_400_000
    const payload = LogExercisePayloadSchema.parse({
      sessionName: 'Workout',
      workoutSessionId: crypto.randomUUID(),
      exerciseLogId: crypto.randomUUID(),
      exercise,
      sets: 1,
      weights: [weight],
      reps: [5],
      localDate: new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(at)),
      workoutStartedAt: at,
      setEndTimes: [at + 60_000],
      // A planned bar only bears on the estimate beside the style that says what share of the basis it is.
      ...(where.plannedWeights && { progressionStyle: [{ pct: 80, reps: 5, restSec: 90, useFor1rm: true }] }),
      ...where,
    })
    await logExerciseWithRepo(repo, user, payload, TZ)
    return {
      /** What is stored for this log, whatever else the person has logged. */
      estimate: async () => (await pool.query('SELECT estimated_1rm FROM exercise_logs WHERE id = $1', [payload.exerciseLogId])).rows[0].estimated_1rm,
      /** Saves the same log again, unchanged. */
      saveAgain: async () => { await logExerciseWithRepo(repo, user, payload, TZ) },
    }
  }

  /** A program whose one session is also called "Workout", made now: after any empty workout. */
  async function program(user: string) {
    const one = async (sql: string, args: unknown[]) => (await pool.query(sql, args)).rows[0].id as string
    const styleId = await one(`INSERT INTO progression_styles (user_id, name) VALUES ($1, 'P5102 style') RETURNING id`, [user])
    await pool.query(`INSERT INTO style_sets (style_id, set_number, pct, reps, use_for_1rm) VALUES ($1, 1, 80, 5, true)`, [styleId])
    const phaseSet = await one(`INSERT INTO phase_sets (user_id, name) VALUES ($1, 'P5102 phases') RETURNING id`, [user])
    await pool.query(`INSERT INTO program_phases (phase_set_id, position, name, duration_cycles, phase_type) VALUES ($1, 0, 'Build', 4, 'normal')`, [phaseSet])
    const programId = await one(
      `INSERT INTO programs (user_id, name, is_active, phase_mode, phase_set_id, sessions_per_cycle, started_at)
       VALUES ($1, 'P5102 program', true, 'automatic', $2, 2, now() - interval '30 days') RETURNING id`, [user, phaseSet])
    const sessionId = await one(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Workout', 0) RETURNING id`, [programId])
    await one(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Other day', 1) RETURNING id`, [programId])
    for (const [position, name] of [BOTH, TYPED, NEW].entries()) {
      await pool.query(
        `INSERT INTO session_exercises (id, session_id, exercise_name, position, exercise_role, muscle_groups, style_id)
         VALUES (gen_random_uuid(), $1, $2, $3, 'primary', '{}', $4)`, [sessionId, name, position, styleId])
    }
    await pool.query(`INSERT INTO exercise_estimates (user_id, exercise_name, estimated_1rm) VALUES ($1, $2, 60)`, [user, TYPED])
    return { sessionId }
  }

  /** Everything the plan says: per lift what is prescribed, then the phase and the next session by name. */
  async function plan(user: string) {
    who.id = user
    const { sessionId } = made.get(user)!
    const data = await import('@/app/api/workout-data/route')
    const read = async (query: string) => (await data.GET(new NextRequest(`http://x/api/workout-data?${query}`))).json()
    const session = await read(`session=${sessionId}`)
    const batch = await read('session=all')
    const meta = await read('tab=meta')
    const lifts = (list: Record<string, unknown>[]) => list.map(x => ({
      name: x.name, basis: x.estimated1rm, target: x.target80, opensOn: x.latestWeight, sets: x.defaultSets,
      style: x.progressionStyle, styleName: x.styleName, repMax: x.prevRepMaxReps, held: x.liftPreference ?? null,
    }))
    const next = await repo.getNextSession(user, TZ)
    const said = {
      session: lifts(session.exercises),
      batch: lifts(batch.perSession[sessionId].exercises),
      phase: session.phaseStatus,
      leader: meta.phaseStatus,
      next: next.session?.name ?? null,
      reason: next.reason,
    }
    // Each person has their own program, so row ids differ; everything a person reads must not.
    return JSON.parse(JSON.stringify(said, (key, value) => key === 'id' || key.endsWith('Id') ? undefined : value)) as typeof said
  }

  async function cleanUp(user: string) {
    for (const table of ['workout_sessions', 'personal_records', 'programs', 'phase_sets', 'progression_styles', 'exercise_estimates']) {
      await pool.query(`DELETE FROM ${table} WHERE user_id = $1`, [user])
    }
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    for (const [user, mail] of [[WITH, 'p5102-with@example.com'], [WITHOUT, 'p5102-without@example.com']]) {
      await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, $2, 'x', $3) ON CONFLICT (id) DO NOTHING`, [user, mail, TZ])
      await cleanUp(user)
    }
  })

  afterAll(async () => {
    for (const user of [WITH, WITHOUT]) {
      await cleanUp(user)
      await pool.query('DELETE FROM users WHERE id = $1', [user])
    }
  })

  it('a program made after an empty workout plans as if it never happened', async () => {
    // The empty workout comes first, with no program anywhere.
    for (const lift of [BOTH, TYPED, NEW]) await log(WITH, lift, 150, 4, { noProgram: true })
    for (const user of [WITH, WITHOUT]) made.set(user, await program(user))
    const without = await plan(WITHOUT)
    expect(without.session.map(x => x.basis)).toEqual([null, 60, null])
    expect(await plan(WITH)).toEqual(without)
  })

  it('saving a program log again reads no basis from an empty workout before it', async () => {
    const saved = new Map<string, Awaited<ReturnType<typeof log>>>()
    for (const user of [WITH, WITHOUT]) {
      const sessionId = made.get(user)!.sessionId
      await log(user, TYPED, 80, 9, { sessionId, plannedWeights: [80] })
      if (user === WITH) await log(user, TYPED, 150, 8, { noProgram: true })
      saved.set(user, await log(user, TYPED, 82, 7, { sessionId, plannedWeights: [82] }))
    }
    const before = await saved.get(WITH)!.estimate()
    expect(before).toBe(await saved.get(WITHOUT)!.estimate())
    // 82 kg read against the 100 kg basis the first log left, not against the empty workout's.
    expect(before).toBe(100)
    for (const user of [WITH, WITHOUT]) await saved.get(user)!.saveAgain()
    expect(await saved.get(WITH)!.estimate()).toBe(before)
  })

  it('one logged between two program sessions changes nothing', async () => {
    for (const user of [WITH, WITHOUT]) {
      await log(user, BOTH, 60, 3, { sessionId: made.get(user)!.sessionId })
      await log(user, BOTH, 62.5, 1, { sessionId: made.get(user)!.sessionId })
    }
    await log(WITH, BOTH, 160, 2, { noProgram: true })
    const without = await plan(WITHOUT)
    expect(without.session[0].basis).toBeGreaterThan(60)
    expect(await plan(WITH)).toEqual(without)
    // And the record still says what was lifted.
    expect((await repo.listPersonalRecords(WITH)).get(BOTH)).toBeGreaterThan(160)
  })
})

describe('the weekly check-in’s hold (#5102)', () => {
  it('takes the last bar from a program’s log, not an empty workout’s', async () => {
    const asked: unknown[] = []
    await loadLiftPreferences({
      listExercisePreferences: async () => new Map([[BOTH, { checkinHeld: true }]]),
      getLastExerciseLogsBatch: async (...args: unknown[]) => { asked.push(args[3]); return new Map() },
    } as never, WITH, [BOTH], { checkinWeekStart: '2026-12-21' })
    expect(asked).toEqual([{ forPlan: true }])
  })
})
