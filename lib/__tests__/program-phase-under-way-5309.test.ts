/**
 * #5309: while a workout is under way, an automatic program's session keeps the phase that workout started
 * with. The phase stored on a workout, and the weights it starts with, are unchanged.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names and numbers; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { fixture, TODAY, TZ } from '@/lib/__tests__/helpers/program-fixture-5196'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()
holdClockAtMiddayOf(TODAY, TZ)
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: TZ } }) }))

const HOUR = 3_600_000
const midnight = () => dateStrMidnightInTz(TODAY, TZ).getTime()
const hoursAgo = (h: number) => new Date(Date.now() - h * HOUR)

describe.skipIf(!canRun)('the phase while a workout is under way (#5309)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let make: ReturnType<typeof fixture>
  let set = ''

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    repo = await (await import('@/lib/data')).getRepository()
    make = fixture(pool, U)
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    vi.setSystemTime(new Date(midnight() + 12 * HOUR))
    await make.user()
    set = await make.phaseSet([['Build', 'normal', 1], ['Deload', 'deload', 1], ['Peak', 'peak', 1]])
  })

  const get = async (tab: string) =>
    (await (await import('@/app/api/workout-data/route')).GET(new NextRequest(`http://t/api/workout-data?tab=${tab}`))).json()
  const programWeek = async () => (await (await import('@/app/api/program-week/route')).GET()).json()

  /** Every read of one session's phase. */
  const phases = async (sessionId: string) => ({
    screen: (await get(sessionId)).phaseStatus.phase.name,
    batch: (await get('all')).perSession[sessionId].phaseStatus.phase.name,
    meta: (await get('meta')).perSessionPhaseStatus.find((s: { sessionId: string }) => s.sessionId === sessionId).phaseStatus.phase.name,
  })
  const all = (name: string) => ({ screen: name, batch: name, meta: name })

  /** An unfinished workout with one set, started and logged at `at`. */
  const open = async (sessionId: string, name: string, at: Date) => {
    const id = await make.workout(sessionId, name, 0)
    await pool.query(`UPDATE workout_sessions SET started_at = $2, completed_at = NULL WHERE id = $1`, [id, at])
    await pool.query(`UPDATE exercise_logs SET logged_at = $2, updated_at = $2 WHERE workout_session_id = $1`, [id, at])
    return id
  }
  const finish = (id: string) => pool.query(`UPDATE workout_sessions SET completed_at = started_at WHERE id = $1`, [id])

  it('keeps the phase the workout started with until it is finished, on a deload too', async () => {
    const p = await make.program({ set })
    await make.workout(p.sessions[0], 'Push', 4)
    const before = await get(p.sessions[0])
    expect(before.phaseStatus.phase.name).toBe('Deload')

    const id = await open(p.sessions[0], 'Push', hoursAgo(0.5))
    expect(await phases(p.sessions[0])).toEqual(all('Deload'))
    // Read again mid-workout: the weights are the ones it started with.
    const sets = (body: { exercises: { sets: unknown }[] }) => body.exercises.map(e => e.sets)
    expect(sets(await get(p.sessions[0]))).toEqual(sets(before))

    await finish(id)
    expect(await phases(p.sessions[0])).toEqual(all('Peak'))
  })

  it('keeps it across midnight, and counts it once its last set is old', async () => {
    const p = await make.program({ set })
    // 23:00 yesterday, read at 00:30 today.
    vi.setSystemTime(new Date(midnight() + 0.5 * HOUR))
    const id = await open(p.sessions[0], 'Push', new Date(midnight() - HOUR))
    expect(await phases(p.sessions[0])).toEqual(all('Build'))
    expect((await programWeek()).phaseName).toBe('Build')

    // Left unfinished on an earlier day: it counts, as before.
    vi.setSystemTime(new Date(midnight() + 12 * HOUR))
    expect(await phases(p.sessions[0])).toEqual(all('Deload'))
    await pool.query(`UPDATE workout_sessions SET started_at = $2 WHERE id = $1`, [id, new Date(midnight() - 72 * HOUR)])
    await pool.query(`UPDATE exercise_logs SET logged_at = $2, updated_at = $2 WHERE workout_session_id = $1`, [id, new Date(midnight() - 72 * HOUR)])
    expect(await phases(p.sessions[0])).toEqual(all('Deload'))
  })

  it('on a second session the same day, counts the finished one and not the one under way', async () => {
    const p = await make.program({ set })
    const first = await open(p.sessions[0], 'Push', hoursAgo(3))
    await finish(first)
    await open(p.sessions[1], 'Pull', hoursAgo(0.5))
    expect(await phases(p.sessions[0])).toEqual(all('Deload'))
    expect(await phases(p.sessions[1])).toEqual(all('Build'))
  })

  it('leaves out a workout under way that carries no session id', async () => {
    const p = await make.program({ set })
    const id = await open(p.sessions[0], 'Push', hoursAgo(0.5))
    await pool.query(`UPDATE workout_sessions SET session_id = NULL WHERE id = $1`, [id])
    expect((await get(p.sessions[0])).phaseStatus.phase.name).toBe('Build')
  })

  // Passes on `main` too: these are its answers.
  it.each([
    ['finished', false],
    ['still under way', true],
  ])('stores the phase `main` stores when the earlier workout is %s', async (_, underWay) => {
    const p = await make.program({ set })
    const earlier = await open(p.sessions[0], 'Push', hoursAgo(1))
    if (!underWay) await finish(earlier)
    const { logExerciseWithRepo } = await import('@trainingai/shared/workout/log-exercise-core')
    const workoutSessionId = randomUUID()
    const log = async (exercise: string) => {
      await logExerciseWithRepo(repo, U, {
        sessionName: 'Push', sessionId: p.sessions[0], exercise, workoutSessionId, localDate: TODAY,
        exerciseLogId: randomUUID(), setLogIds: [randomUUID()], weights: [40], sets: 1, reps: [8],
        workoutStartedAt: Date.now() - 600_000, setEndTimes: [Date.now() - 60_000], muscleGroups: ['chest'],
      } as never, TZ)
      return (await pool.query(`SELECT phase_type FROM workout_sessions WHERE id = $1`, [workoutSessionId])).rows[0].phase_type as string
    }
    expect(await log('Push lift')).toBe('deload')
    // A later exercise of the same workout leaves it as it is.
    expect(await log('Push second lift')).toBe('deload')
  })

  it('does not offer the new block during the last workout, and keeps the offer after it', async () => {
    const short = await make.phaseSet([['Volume', 'normal', 1], ['Deload', 'deload', 1]])
    const p = await make.program({ set: short, sessions: ['Push'] })
    await make.workout(p.sessions[0], 'Push', 3)
    const id = await open(p.sessions[0], 'Push', hoursAgo(0.5))
    expect(await programWeek()).not.toHaveProperty('newBlock')
    expect((await get(p.sessions[0])).phaseStatus).toMatchObject({ blockComplete: false, phase: { name: 'Deload' } })
    await finish(id)
    expect(await programWeek()).toHaveProperty('newBlock')
  })

  it('does not offer it past midnight while that last workout is still under way', async () => {
    const short = await make.phaseSet([['Volume', 'normal', 1], ['Deload', 'deload', 1]])
    const p = await make.program({ set: short, sessions: ['Push'] })
    await make.workout(p.sessions[0], 'Push', 3)
    vi.setSystemTime(new Date(midnight() + 0.5 * HOUR))
    const id = await open(p.sessions[0], 'Push', new Date(midnight() - HOUR))
    expect(await programWeek()).not.toHaveProperty('newBlock')
    await finish(id)
    expect(await programWeek()).toHaveProperty('newBlock')
  })
})
