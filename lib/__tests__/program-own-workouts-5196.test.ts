/**
 * #5196, decision 2: an automatic program counts only its own workouts, and every screen names the phase the
 * workout screen shows for the session up next. #5202 part 1: a late workout takes its phase from the
 * workouts trained before it.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names and numbers; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { fixture, noon, TODAY, TZ } from '@/lib/__tests__/helpers/program-fixture-5196'
import { shiftDateStr } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()
holdClockAtMiddayOf(TODAY, TZ)
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: TZ } }) }))

describe.skipIf(!canRun)('an automatic program counts its own workouts, one answer everywhere (#5196)', () => {
  let pool: import('pg').Pool
  let db: ReturnType<typeof import('@/lib/data/postgres/client').getDb>
  let repo: import('@/lib/data/repository').WorkoutRepository
  let slice: typeof import('@/lib/data/postgres/slices/programs')
  let make: ReturnType<typeof fixture>
  let set = ''

  beforeAll(async () => {
    const client = await import('@/lib/data/postgres/client')
    await client.ensureSchema()
    pool = client.getPool()
    db = client.getDb()
    repo = await (await import('@/lib/data')).getRepository()
    slice = await import('@/lib/data/postgres/slices/programs')
    make = fixture(pool, U)
  })
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = $1`, [U]) })
  beforeEach(async () => {
    await make.user()
    set = await make.phaseSet([['Build', 'normal', 2], ['Deload', 'deload', 1], ['Peak', 'peak', 2]])
  })

  const counts = async (programId: string) => Object.fromEntries((await repo.getProgramPhaseState(U, programId)).sessionCounts)
  const programWeek = async () => (await (await import('@/app/api/program-week/route')).GET()).json()
  const weights = async () => (await (await import('@/app/api/weights-summary/route')).GET(new NextRequest('http://t/api/weights-summary') as never)).json()
  const meta = async () => (await (await import('@/app/api/workout-data/route')).GET(new NextRequest('http://t/api/workout-data?tab=meta'))).json()
  const anchorOf = async (id: string) => (await pool.query(`SELECT cycle_anchor_at FROM programs WHERE id = $1`, [id])).rows[0].cycle_anchor_at as Date | null

  it('leaves out another program’s session of the same name, and keeps its own removed session and unlinked rows', async () => {
    const old = await make.program({ name: 'Old', active: false, mode: 'manual' })
    const p = await make.program({ set })
    const removed = (await pool.query(
      `INSERT INTO program_sessions (program_id, name, position, deleted_at) VALUES ($1,'Push',9,now()) RETURNING id`, [p.id])).rows[0].id
    await make.workout(p.sessions[0], 'Push', 8)
    await make.workout(removed, 'Push', 6)
    await make.workout(null, 'PUSH', 4)
    await make.workout(old.sessions[0], 'Push', 2)
    expect(await counts(p.id)).toEqual({ [p.sessions[0]]: 3 })
    expect(Object.fromEntries(await repo.countAllSessionsSinceStart(U, p.id))).toEqual({ [p.sessions[0]]: 3 })
  })

  it('every screen names the phase of the session up next', async () => {
    const p = await make.program({ set })
    // Push twice, Pull never: Pull is up next, in Build. All workouts together would read as one cycle of two.
    await make.workout(p.sessions[0], 'Push', 6)
    await make.workout(p.sessions[0], 'Push', 4)
    const other = await make.program({ name: 'Other', active: false, mode: 'manual', sessions: ['Legs'] })
    for (const day of [9, 10, 11, 12]) await make.workout(other.sessions[0], 'Legs', day)

    const screen = (await meta()).perSessionPhaseStatus.find((s: { sessionName: string }) => s.sessionName === 'Pull').phaseStatus
    expect(screen.phase.name).toBe('Build')
    expect((await meta()).phaseStatus.phase.name).toBe('Build')
    // One Push of the two is ahead of Pull: position 1 of a two-session cycle, cycle 1 of 5.
    expect(await programWeek()).toMatchObject({ mode: 'cycle', phaseName: 'Build', cycleCurrent: 1, cycleTotal: 5, sessionsCount: 1, sessionsPerCycle: 2 })
    expect(await weights()).toMatchObject({ phaseName: 'Build', cycleLabel: 'C1/2' })
    const { readProgramPhaseNow } = await import('@trainingai/shared/workout/program-phase-now')
    const program = (await repo.getActiveProgram(U))!
    expect((await readProgramPhaseNow(repo, U, program, TZ))!.status.phase.phaseType).toBe('normal')
    expect(await repo.getNextSession(U, TZ)).toMatchObject({ upNextSessionId: p.sessions[1] })
  })

  it('once today’s workout is done, the program’s phase is that of the session the rotation puts next', async () => {
    const p = await make.program({ set })
    await make.workout(p.sessions[1], 'Pull', 3)
    await make.workout(p.sessions[0], 'Push', 2)
    await make.workout(p.sessions[0], 'Push', 0)
    const next = await repo.getNextSession(U, TZ)
    expect(next.session!.id).toBe(p.sessions[0])
    expect(next.upNextSessionId).toBe(p.sessions[1])
    // Push has two workouts and is at the deload; Pull, up next, has one and is still building.
    expect((await programWeek()).phaseName).toBe('Build')
  })

  it('every screen keeps naming the workout in progress, and moves on once it is finished', async () => {
    const p = await make.program({ set })
    await pool.query(`UPDATE users SET height_cm = 175, date_of_birth = '1990-01-01', sex = 'male', activity_level = 'moderate', fitness_goal = 'maintain' WHERE id = $1`, [U])
    await pool.query(`INSERT INTO body_metrics (user_id, date, weight_kg) VALUES ($1,$2,80)`, [U, TODAY])
    await make.workout(p.sessions[0], 'Push', 8)
    await make.workout(p.sessions[1], 'Pull', 7)
    await make.workout(p.sessions[0], 'Push', 4)
    await make.workout(p.sessions[1], 'Pull', 3)
    const third = await make.workout(p.sessions[0], 'Push', 0)
    await pool.query(`UPDATE workout_sessions SET completed_at = NULL WHERE id = $1`, [third])

    const read = async () => {
      const program = (await repo.getActiveProgram(U))!
      const { readProgramPhaseNow } = await import('@trainingai/shared/workout/program-phase-now')
      const { handlerFor } = await import('@/lib/coach/apply')
      const deload = await handlerFor('early_deload', TODAY, TZ).preview(db, U, { domain: 'early_deload', targetId: p.id, changes: [{ id: 'c', field: 'deloadNow', from: false, to: true }] } as never)
      const { POST } = await import('@/app/api/nutrition-goals/recommend/route')
      const recommended = await (await POST(new NextRequest('http://t/api/nutrition-goals/recommend', { method: 'POST' }) as never)).json()
      const tab = await meta()
      return {
        screenPush: tab.perSessionPhaseStatus.find((s: { sessionName: string }) => s.sessionName === 'Push').phaseStatus.phase.name,
        meta: tab.phaseStatus.phase.name,
        more: (await programWeek()).phaseName,
        health: (await weights()).phaseName,
        shared: (await readProgramPhaseNow(repo, U, program, TZ))!.status.phase.name,
        calories: /phase is a deload phase/.test(recommended.reasoning),
        into: deload.consequences.map(c => c.text).find(t => t.includes('into this cycle'))!.slice(0, 16),
      }
    }

    // Under way: the workout screen already reads ahead (#5196 round two, filed separately); the program does not.
    expect(await read()).toEqual({ screenPush: 'Peak', meta: 'Deload', more: 'Deload', health: 'Deload', shared: 'Deload', calories: true, into: 'You are 0 of 2 s' })
    await pool.query(`UPDATE workout_sessions SET completed_at = started_at WHERE id = $1`, [third])
    // Finished: Pull is up next, with two workouts, at the deload.
    expect(await read()).toEqual({ screenPush: 'Peak', meta: 'Deload', more: 'Deload', health: 'Deload', shared: 'Deload', calories: true, into: 'You are 1 of 2 s' })
  })

  it('walking a rotation set by set never moves the phase or the cycle up and then back', async () => {
    const short = await make.phaseSet([['Build', 'normal', 1], ['Deload', 'deload', 1], ['Peak', 'normal', 1]])
    const p = await make.program({ set: short })
    const order = ['Build', 'Deload', 'Peak']
    const seen: { at: number; phase: number }[] = []
    const read = async () => {
      const week = await programWeek()
      const tab = await meta()
      expect(tab.phaseStatus.phase.name).toBe(week.phaseName)
      seen.push({ at: week.sessionsCount, phase: order.indexOf(week.phaseName) })
    }
    for (let i = 0; i < 6; i++) {
      await read()
      const id = await make.workout(p.sessions[i % 2], i % 2 ? 'Pull' : 'Push', 0)
      await pool.query(`UPDATE workout_sessions SET completed_at = NULL WHERE id = $1`, [id])
      await read()
      await pool.query(`UPDATE workout_sessions SET completed_at = started_at WHERE id = $1`, [id])
      await read()
      await pool.query(`UPDATE workout_sessions SET started_at = $2, completed_at = $2 WHERE id = $1`, [id, noon(6 - i)])
    }
    expect(seen.map(r => r.at)).toEqual([...seen.map(r => r.at)].sort((a, b) => a - b))
    expect(seen.map(r => r.phase)).toEqual([...seen.map(r => r.phase)].sort((a, b) => a - b))
    expect([seen[0], seen[1], seen[seen.length - 1]]).toEqual([{ at: 0, phase: 0 }, { at: 0, phase: 0 }, { at: 6, phase: 2 }])
  })

  it('the Workouts tab still gets the program when the next-session read fails', async () => {
    const p = await make.program({ set })
    const broken = vi.spyOn(repo, 'getNextSession').mockRejectedValue(new Error('read failed'))
    const tab = await meta()
    broken.mockRestore()
    expect(tab.program.id).toBe(p.id)
    expect(tab.phaseStatus).toBeNull()
    expect(tab.perSessionPhaseStatus).toHaveLength(p.sessions.length)
  })

  it('reading the program phase hands the program on, so it is not read twice', async () => {
    const p = await make.program({ set })
    const program = (await repo.getActiveProgram(U))!
    const { readProgramPhaseNow } = await import('@trainingai/shared/workout/program-phase-now')
    const read = vi.spyOn(repo, 'getActiveProgram')
    expect((await readProgramPhaseNow(repo, U, program, TZ))!.sessionsPerCycle).toBe(p.sessions.length)
    expect(read).not.toHaveBeenCalled()
    read.mockRestore()
  })

  it('the early deload preview counts into the cycle the same way', async () => {
    const p = await make.program({ set, sessions: ['Push', 'Pull', 'Legs'], perCycle: 4 })
    await make.workout(p.sessions[0], 'Push', 5)
    const apply = await import('@/lib/coach/apply')
    const handler = apply.handlerFor('early_deload', TODAY, TZ)
    const preview = await handler.preview(db, U, { domain: 'early_deload', targetId: p.id, changes: [{ id: 'c', field: 'deloadNow', from: false, to: true }] } as never)
    expect(preview.consequences.map(c => c.text)).toContain('You are 1 of 3 sessions into this cycle — the deload starts 2 sessions early')
  })

  it('the Coach reports no move for sessions per cycle on an automatic program', async () => {
    const p = await make.program({ set })
    for (const day of [2, 4, 6, 8]) await make.workout(p.sessions[0], 'Push', day)
    const { programPhaseHandler } = await import('@/lib/coach/domains/program-phase')
    const preview = await programPhaseHandler.preview(db, U, { domain: 'program_phase', targetId: p.id, changes: [{ id: 'c', field: 'sessionsPerCycle', from: 2, to: 4 }] } as never)
    expect(preview.consequences.map(c => c.text).join(' ')).not.toMatch(/cycle \d/)
  })

  it('“Recalculate cycle position” uses one cycle per session and this program’s workouts', async () => {
    const short = await make.phaseSet([['Build', 'normal', 2], ['Peak', 'peak', 1]])
    // Sessions per cycle says 4; the program has 2 sessions, so a block is 6 workouts.
    const p = await make.program({ set: short, perCycle: 4 })
    for (let day = 8; day >= 1; day--) await make.workout(p.sessions[day % 2], day % 2 ? 'Pull' : 'Push', day)
    const other = await make.program({ name: 'Other', active: false, mode: 'manual', sessions: ['Legs'] })
    await make.workout(other.sessions[0], 'Legs', 0)
    await slice.autoRecalibrateCycleAnchor(db, U, p.id)
    expect(await counts(p.id)).toEqual({ [p.sessions[0]]: 1, [p.sessions[1]]: 1 })
  })

  it.each([['through the settings writer', false], ['through a program save', true]])(
    'automatic → manual → automatic works the anchor out again (%s)', async (_label, viaSave) => {
      const p = await make.program({ set })
      await pool.query(`UPDATE programs SET cycle_anchor_at = $2 WHERE id = $1`, [p.id, noon(50)])
      const enter = async (mode: 'manual' | 'automatic') => {
        if (viaSave) {
          const [program] = (await repo.listPrograms(U)).filter(x => x.id === p.id)
          await repo.saveProgram(U, { ...program, phaseMode: mode })
        }
        await repo.updateProgramPhaseSettings(p.id, U, { phaseMode: mode, phaseSetId: set })
      }
      await enter('manual')
      for (const day of [3, 2, 1]) await make.workout(p.sessions[0], 'Push', day)
      await enter('automatic')
      // Three workouts is inside the ten-workout block, so all three count and nothing older does.
      expect((await anchorOf(p.id))!.getTime()).toBeGreaterThan(noon(50).getTime())
      expect(await counts(p.id)).toEqual({ [p.sessions[0]]: 3 })
      // Saved again while automatic: the anchor stays.
      const anchor = await anchorOf(p.id)
      await enter('automatic')
      expect(await anchorOf(p.id)).toEqual(anchor)
    })

  describe('a workout that arrives late (#5202)', () => {
    let core: typeof import('@trainingai/shared/workout/log-exercise-core')
    beforeAll(async () => { core = await import('@trainingai/shared/workout/log-exercise-core') })

    const log = async (session: string, daysAgo: number) => {
      const workoutSessionId = randomUUID()
      await core.logExerciseWithRepo(repo, U, {
        sessionName: 'Push', sessionId: session, exercise: 'Push lift', workoutSessionId, localDate: shiftDateStr(TODAY, -daysAgo),
        exerciseLogId: randomUUID(), setLogIds: [randomUUID()], weights: [40], sets: 1, reps: [8],
        workoutStartedAt: noon(daysAgo).getTime() - 600_000, setEndTimes: [noon(daysAgo).getTime() - 60_000], muscleGroups: ['chest'],
      } as never, TZ)
      return (await pool.query(
        `SELECT ws.phase_type, el.estimated_1rm::float AS e1rm, el.exercise_deloaded FROM workout_sessions ws JOIN exercise_logs el ON el.workout_session_id = ws.id WHERE ws.id = $1`,
        [workoutSessionId])).rows[0]
    }

    it('takes the phase of its place, not the one a later workout has moved the program to', async () => {
      const p = await make.program({ set, sessions: ['Push'] })
      await log(p.sessions[0], 10)
      // The third workout (the deload week's place) is uploaded before the second.
      await log(p.sessions[0], 2)
      const second = await log(p.sessions[0], 6)
      expect(second.phase_type).toBe('normal')
      expect(second.e1rm).toBeGreaterThan(0)
      expect(second.exercise_deloaded).toBe(false)
    })

    it('one trained before the program’s anchor takes the phase the program stands at', async () => {
      const p = await make.program({ set, sessions: ['Push'] })
      await pool.query(`UPDATE programs SET cycle_anchor_at = $2 WHERE id = $1`, [p.id, new Date(noon(6).getTime() - 600_000)])
      await make.workout(p.sessions[0], 'Push', 4)
      await make.workout(p.sessions[0], 'Push', 2)
      // Two since the anchor: the deload. Counting only what came before this one would call it the first phase.
      expect((await log(p.sessions[0], 10)).phase_type).toBe('deload')
    })

    it('counts the workouts trained before it, in order as before', async () => {
      const p = await make.program({ set, sessions: ['Push'] })
      expect((await log(p.sessions[0], 10)).phase_type).toBe('normal')
      expect((await log(p.sessions[0], 6)).phase_type).toBe('normal')
      expect((await log(p.sessions[0], 2)).phase_type).toBe('deload')
    })
  })
})
