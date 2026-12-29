/**
 * #5309: the phase the server shows when a workout is started is the phase that workout is stored with,
 * also when an earlier one was left unfinished. The app holds a workout's phase on the phone; the server's
 * count is not changed, because it cannot tell carrying on with a workout from starting another.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names and numbers; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { fixture, TODAY, TZ } from '@/lib/__tests__/helpers/program-fixture-5196'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()
holdClockAtMiddayOf(TODAY, TZ)
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: TZ } }) }))

const PHASES = [['Build', 'normal', 1], ['Deload', 'deload', 1], ['Peak', 'peak', 1], ['Testing', 'testing', 1]] as [string, string, number][]

describe.skipIf(!canRun)('the phase shown at a start is the phase stored (#5309)', () => {
  let pool: import('pg').Pool
  let repo: import('@/lib/data/repository').WorkoutRepository
  let make: ReturnType<typeof fixture>

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    repo = await (await import('@/lib/data')).getRepository()
    make = fixture(pool, U)
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => { await make.user() })

  const shown = async (sessionId: string): Promise<string> =>
    (await (await (await import('@/app/api/workout-data/route')).GET(new NextRequest(`http://t/api/workout-data?tab=${sessionId}`))).json())
      .phaseStatus.phase.name

  /** Logs one lift of a workout through the same code as the app's upload, and reads what was stored. */
  const log = async (sessionId: string, workoutSessionId: string, minutesAgo: number, exercise = 'Push lift') => {
    const startedAt = Date.now() - minutesAgo * 60_000
    const { logExerciseWithRepo } = await import('@trainingai/shared/workout/log-exercise-core')
    await logExerciseWithRepo(repo, U, {
      sessionName: 'Push', sessionId, exercise, workoutSessionId, localDate: TODAY,
      exerciseLogId: randomUUID(), setLogIds: [randomUUID()], weights: [40], sets: 1, reps: [8],
      workoutStartedAt: startedAt, setEndTimes: [startedAt + 60_000], muscleGroups: ['chest'],
    } as never, TZ)
    return (await pool.query(`SELECT phase_type FROM workout_sessions WHERE id = $1`, [workoutSessionId])).rows[0].phase_type as string
  }
  const typeOf = (name: string) => PHASES.find(p => p[0] === name)![1]

  // What `main` shows and stores. `left` is an earlier workout from today with one set, never finished.
  it.each([
    ['nothing before it', [], 'Build'],
    ['one finished workout', ['finished'], 'Deload'],
    ['a workout that was left', ['left'], 'Deload'],
    ['a finished one, then one that was left', ['finished', 'left'], 'Peak'],
  ] as const)('after %s', async (_, earlier, phase) => {
    const p = await make.program({ set: await make.phaseSet(PHASES) })
    for (const [i, kind] of earlier.entries()) {
      const id = randomUUID()
      await log(p.sessions[0], id, 120 - i * 40)
      if (kind === 'finished') await pool.query(`UPDATE workout_sessions SET completed_at = now() WHERE id = $1`, [id])
    }
    expect(await shown(p.sessions[0])).toBe(phase)
    const next = randomUUID()
    expect(await log(p.sessions[0], next, 10)).toBe(typeOf(phase))
    // A later lift of the same workout leaves it as it is.
    expect(await log(p.sessions[0], next, 10, 'Push second lift')).toBe(typeOf(phase))
  })
})
