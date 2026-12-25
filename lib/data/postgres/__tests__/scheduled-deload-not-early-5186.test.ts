/**
 * #5186: a workout logged in a program's scheduled deload phase was stored as an early deload, which the cycle
 * count leaves out, so an automatic program never moved past the phase. #5184: ending or undoing an early deload
 * then cleared that mark.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names and numbers; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { sql } from 'drizzle-orm'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { dateStrMidnightInTz, shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
import { liftProgress } from '@trainingai/shared/ai-periodization/plan-progress'

const canRun = !!process.env.DATABASE_URL
const TZ = 'Australia/Brisbane'
const TODAY = todayInTz(TZ)
holdClockAtMiddayOf(TODAY, TZ)

const U = randomUUID()
const LIFT = `Deload Press ${U.slice(0, 8)}`

describe.skipIf(!canRun)('a scheduled deload phase is not an early deload (#5186, #5184)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let repo: import('@/lib/data/repository').WorkoutRepository
  let core: typeof import('@trainingai/shared/workout/log-exercise-core')
  let apply: typeof import('@/lib/coach/apply')
  let wsIsDeloadSession: typeof import('@/lib/data/postgres/slices/periodization').wsIsDeloadSession
  let program = ''
  let session = ''
  const phaseIds: string[] = []

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    repo = await (await import('@/lib/data')).getRepository()
    core = await import('@trainingai/shared/workout/log-exercise-core')
    apply = await import('@/lib/coach/apply')
    wsIsDeloadSession = (await import('@/lib/data/postgres/slices/periodization')).wsIsDeloadSession
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [U]) })

  beforeEach(async () => {
    await pool.query(`DELETE FROM users WHERE id = $1`, [U])
    await pool.query(`INSERT INTO users (id, email, password_hash, timezone) VALUES ($1,$2,'x',$3)`, [U, `q5186-${U}@example.com`, TZ])
    const phaseSet = (await pool.query(`INSERT INTO phase_sets (user_id, name) VALUES ($1,'Build and deload') RETURNING id`, [U])).rows[0].id
    phaseIds.length = 0
    for (const [position, type] of [[0, 'normal'], [1, 'deload'], [2, 'peak']] as const) {
      phaseIds.push((await pool.query(
        `INSERT INTO program_phases (phase_set_id, position, name, duration_cycles, phase_type) VALUES ($1,$2,$3,1,$3) RETURNING id`,
        [phaseSet, position, type])).rows[0].id)
    }
    program = (await pool.query(
      `INSERT INTO programs (user_id, name, is_active, phase_mode, phase_set_id, started_at) VALUES ($1,'Automatic',true,'automatic',$2,$3) RETURNING id`,
      [U, phaseSet, shiftDateStr(TODAY, -30)])).rows[0].id
    session = (await pool.query(`INSERT INTO program_sessions (program_id, name, position) VALUES ($1,'Upper',0) RETURNING id`, [program])).rows[0].id
    await pool.query(`INSERT INTO session_exercises (session_id, exercise_name, position, exercise_role) VALUES ($1,$2,0,'primary')`, [session, LIFT])
  })

  /** One workout of the program's session, `daysAgo` days back at midday, logged the way the app logs it. */
  const log = async (daysAgo: number) => {
    const day = shiftDateStr(TODAY, -daysAgo)
    const noon = dateStrMidnightInTz(day, TZ).getTime() + 12 * 3_600_000
    const workoutSessionId = randomUUID()
    await core.logExerciseWithRepo(repo, U, {
      sessionName: 'Upper', sessionId: session, exercise: LIFT, workoutSessionId, localDate: day,
      exerciseLogId: randomUUID(), setLogIds: [randomUUID()], weights: [40], sets: 1, reps: [8],
      workoutStartedAt: noon - 600_000, setEndTimes: [noon - 60_000], muscleGroups: ['chest'],
    } as never, TZ)
    return workoutSessionId
  }
  const row = async (id: string) => (await pool.query(
    `SELECT phase_id, phase_type, is_early_deload FROM workout_sessions WHERE id = $1`, [id])).rows[0]
  const marked = async (id: string) => (await row(id)).is_early_deload as boolean
  const counted = async () => (await repo.countAllSessionsSinceStart(U, program)).get(session) ?? 0
  const change = async (to: boolean) => {
    const changes = [{ id: 'c', field: 'deloadNow', from: !to, to }]
    const res = await apply.applyCoachPatch(db, U, { domain: 'early_deload', targetId: program, changes } as never, ['c'], TODAY, TZ)
    expect(res).toMatchObject({ ok: true })
    return (res as { changeId: string }).changeId
  }
  const undo = async (id: string) => expect(await apply.undoCoachChange(db, U, id)).toMatchObject({ ok: true })

  it('counts the deload workout and moves on to the next phase', async () => {
    const build = await log(6)
    const deload = await log(4)
    const next = await log(2)
    expect((await row(build)).phase_type).toBe('normal')
    expect(await row(deload)).toMatchObject({ phase_type: 'deload', is_early_deload: false })
    expect(await row(next)).toMatchObject({ phase_type: 'peak', phase_id: phaseIds[2], is_early_deload: false })
    expect(await counted()).toBe(3)
    expect((await repo.getProgramPhaseState(U, program)).sessionCounts.get(session)).toBe(3)
    expect(await repo.countSessionsSinceStart(U, program)).toBe(3)
  })

  it('every reader that asks "was this a deload?" still answers yes for it', async () => {
    await log(6)
    const deload = await log(4)
    // Adherence, muscle-day counts and the weekly check-in share this SQL test.
    const { rows } = await db.execute<{ id: string }>(sql`SELECT ws.id FROM workout_sessions ws WHERE ws.user_id = ${U} AND ${wsIsDeloadSession}`)
    expect(rows.map(r => r.id)).toEqual([deload])
    // Records: the deload set is no candidate, and it stores no estimate.
    const best = await repo.bestQualifyingPersonalRecord(U, LIFT, {})
    const logs = (await pool.query(`SELECT workout_session_id, estimated_1rm, logged_at FROM exercise_logs WHERE workout_session_id IN (SELECT id FROM workout_sessions WHERE user_id = $1)`, [U])).rows
    expect(best?.loggedAt).toEqual(logs.find(l => l.workout_session_id !== deload).logged_at)
    // Plan progress leaves it out of the block, as it did when the row was also marked early.
    await pool.query(`UPDATE workout_sessions SET completed_at = started_at + interval '1 hour' WHERE user_id = $1`, [U])
    const readLogs = await repo.getSessionReadLogs(U, new Date(Date.now() - 30 * 86_400_000), new Date())
    const progress = liftProgress({ exerciseName: LIFT, role: 'primary', weightStepKg: 2.5, repCeiling: null }, readLogs, new Date(Date.now() - 30 * 86_400_000), TZ)
    expect(progress.sessions).toHaveLength(1)
  })

  it('a confirmed early week still marks its workouts, during a scheduled deload too', async () => {
    await log(3)
    await change(true)
    const during = await log(0)
    expect(await row(during)).toMatchObject({ phase_type: 'deload', is_early_deload: true })
    // As before: the early week's workout does not count, so the deload phase waits for one that does.
    expect(await counted()).toBe(1)
  })

  it('#5184: starting marks the day’s scheduled-deload workout; Undo and End put it back', async () => {
    await log(3)
    const today = await log(0)
    expect(await marked(today)).toBe(false)
    const started = await change(true)
    expect(await marked(today)).toBe(true)
    await undo(started)
    expect(await marked(today)).toBe(false)
    await change(true)
    await change(false)
    expect(await marked(today)).toBe(false)
  })

  it('#5184: Undo leaves the mark a workout already had from the old logging', async () => {
    await log(3)
    const today = await log(0)
    await pool.query(`UPDATE workout_sessions SET is_early_deload = true WHERE id = $1`, [today])
    await undo(await change(true))
    expect(await marked(today)).toBe(true)
  })

  it('#5184: Undo of a start recorded before this fix leaves a deload-phase workout marked', async () => {
    await log(3)
    const today = await log(0)
    await pool.query(`UPDATE workout_sessions SET is_early_deload = true WHERE id = $1`, [today])
    const started = await change(true)
    // A record written by the old code carries no list of what was already marked.
    await pool.query(`UPDATE coach_changes SET before_state = before_state - 'keepMarked' WHERE id = $1`, [started])
    await undo(started)
    expect(await marked(today)).toBe(true)
  })
})
