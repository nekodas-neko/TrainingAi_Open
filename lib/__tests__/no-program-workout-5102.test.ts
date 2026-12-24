// #5102: an empty workout counts as training and moves no program: not the next session, not the
// week or phase, not the weight a plan loads from, not even for a program made after it.
//
// Runs only against a real local dev Postgres; skips where DATABASE_URL is not set.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { programSessionFor } from '@trainingai/shared/workout/session-identity'
import { NO_PROGRAM_PHASE } from '@trainingai/shared/workout/no-program'
import { LogExercisePayloadSchema } from '@trainingai/shared/workout/log-payload'

const canRun = !!process.env.DATABASE_URL
const USER = '00000000-0000-4000-8000-000000510201'
const EX = 'P5102 Cable Row'
const TZ = 'Australia/Brisbane'

describe('a later session named "Workout" (#5102)', () => {
  const sessions = [{ id: 's1', name: 'Workout' }]

  it('adopts an older unlinked row of that name, but never an empty workout', () => {
    expect(programSessionFor({ sessionName: 'Workout' }, sessions)?.id).toBe('s1')
    expect(programSessionFor({ sessionName: 'Workout', phaseType: NO_PROGRAM_PHASE }, sessions)).toBeUndefined()
  })
})

describe.skipIf(!canRun)('an empty workout on the server (#5102)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let programId = ''
  let sessionId = ''

  async function log(noProgram: boolean, weight: number, daysAgo: number) {
    const { logExerciseWithRepo } = await import('@trainingai/shared/workout/log-exercise-core')
    const at = Date.now() - daysAgo * 86_400_000
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(at))
    return logExerciseWithRepo(repo, USER, LogExercisePayloadSchema.parse({
      sessionName: 'Workout',
      workoutSessionId: crypto.randomUUID(),
      exerciseLogId: crypto.randomUUID(),
      exercise: EX,
      weights: [weight],
      sets: 1,
      reps: [8],
      localDate: date,
      workoutStartedAt: at,
      setEndTimes: [at + 60_000],
      ...(noProgram ? { noProgram: true } : {}),
    }), TZ)
  }

  async function programState() {
    const phase = await repo.getProgramPhaseState(USER, programId)
    return {
      sinceStart: await repo.countSessionsSinceStart(USER, programId),
      bySession: [...(await repo.countAllSessionsSinceStart(USER, programId))],
      phaseCounts: [...phase.sessionCounts],
      basis: (await repo.getLastRealOneRmBatch(USER, [EX])).get(EX)?.estimated1rm,
    }
  }

  const stored = async (workoutSessionId: string) => (await pool.query(
    'SELECT session_id, phase_type, phase_id FROM workout_sessions WHERE id = $1', [workoutSessionId])).rows[0]

  async function cleanUp() {
    await pool.query('DELETE FROM workout_sessions WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM personal_records WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM programs WHERE user_id = $1', [USER])
    await pool.query('DELETE FROM phase_sets WHERE user_id = $1', [USER])
  }

  beforeAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    const { getRepository } = await import('@/lib/data')
    pool = getPool()
    repo = await getRepository()
    await pool.query(
      `INSERT INTO users (id, email, password_hash, timezone) VALUES ($1, 'p5102@example.com', 'x', $2)
       ON CONFLICT (id) DO NOTHING`, [USER, TZ])
    await cleanUp()
    const phaseSet = (await pool.query(
      `INSERT INTO phase_sets (user_id, name) VALUES ($1, 'P5102 phases') RETURNING id`, [USER])).rows[0].id
    await pool.query(
      `INSERT INTO program_phases (phase_set_id, position, name, duration_cycles, phase_type)
       VALUES ($1, 0, 'Build', 4, 'normal')`, [phaseSet])
    programId = (await pool.query(
      `INSERT INTO programs (user_id, name, is_active, phase_mode, phase_set_id, sessions_per_cycle, started_at)
       VALUES ($1, 'P5102 program', true, 'automatic', $2, 2, now() - interval '30 days') RETURNING id`,
      [USER, phaseSet])).rows[0].id
    sessionId = (await pool.query(
      `INSERT INTO program_sessions (program_id, name, position) VALUES ($1, 'Workout', 0) RETURNING id`,
      [programId])).rows[0].id
  })

  afterAll(async () => {
    await cleanUp()
    await pool.query('DELETE FROM users WHERE id = $1', [USER])
  })

  it('leaves the program, its counts and its weight basis as they were', async () => {
    await log(false, 60, 3)
    const before = await programState()
    expect(before.sinceStart).toBe(1)
    expect(before.bySession).toEqual([[sessionId, 1]])

    const empty = await log(true, 100, 0)

    expect(await programState()).toEqual(before)
    expect(await stored(empty.workoutSessionId)).toEqual(
      { session_id: null, phase_type: NO_PROGRAM_PHASE, phase_id: null })
  })

  it('still counts as training: a record, and what was done last', async () => {
    expect(empty1rm(await repo.listPersonalRecords(USER))).toBe(true)
    expect((await repo.getLastExerciseLogsBatch(USER, [EX])).get(EX)?.sets[0]?.weightKg).toBe(100)
  })

  const empty1rm = (records: Map<string, number>) => (records.get(EX) ?? 0) > 100
})
