/**
 * #5196, decision 1: an automatic program whose last phase is finished trains "between blocks" until a new
 * block is started, once, by hand.
 *
 * Runs only against a real Postgres (DATABASE_URL). Made-up names and numbers; no model is called.
 */
import { randomUUID } from 'node:crypto'
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { fixture, noon, TODAY, TZ } from '@/lib/__tests__/helpers/program-fixture-5196'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'

const canRun = !!process.env.DATABASE_URL
const U = randomUUID()
const STRANGER = randomUUID()
holdClockAtMiddayOf(TODAY, TZ)
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: U, timezone: TZ } }) }))
// Off: this file taps more often than the route's limit, and whether that tripped depended on the hour it ran
// (the held clock against the database's own window).
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

describe.skipIf(!canRun)('starting a new block (#5196)', () => {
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
  afterAll(async () => { await pool?.query(`DELETE FROM users WHERE id = ANY($1)`, [[U, STRANGER]]) })
  beforeEach(async () => {
    await make.user()
    set = await make.phaseSet([['Accumulation', 'normal', 1], ['Deload', 'deload', 1], ['Accessory', 'accessory', 0]])
  })

  const programWeek = async () => (await (await import('@/app/api/program-week/route')).GET()).json()
  const weights = async () => (await (await import('@/app/api/weights-summary/route')).GET(new NextRequest('http://t/api/weights-summary') as never)).json()
  const meta = async () => (await (await import('@/app/api/workout-data/route')).GET(new NextRequest('http://t/api/workout-data?tab=meta'))).json()
  const start = async (body: unknown) => {
    const { POST } = await import('@/app/api/program-week/new-block/route')
    const res = await POST(new NextRequest('http://t/api/program-week/new-block', { method: 'POST', body: JSON.stringify(body) }))
    return { status: res.status, body: await res.json() }
  }
  const anchorOf = async (id: string) =>
    ((await pool.query(`SELECT cycle_anchor_at FROM programs WHERE id = $1`, [id])).rows[0].cycle_anchor_at as Date | null)?.toISOString() ?? null
  /** A two-session program with both sessions through the whole block. */
  const finished = async (o: { phaseSet?: string; each?: number } = {}) => {
    const p = await make.program({ set: o.phaseSet ?? set })
    for (let i = 0; i < (o.each ?? 2); i++) {
      await make.workout(p.sessions[0], 'Push', 8 - 2 * i)
      await make.workout(p.sessions[1], 'Pull', 7 - 2 * i)
    }
    return p
  }
  const stored = async () => (await pool.query(
    `SELECT ws.id, ws.started_at, ws.phase_type, el.estimated_1rm, sl.weight_kg FROM workout_sessions ws
       JOIN exercise_logs el ON el.workout_session_id = ws.id JOIN set_logs sl ON sl.exercise_log_id = el.id
      WHERE ws.user_id = $1 ORDER BY ws.started_at, ws.id`, [U])).rows

  it('offers it only once the last phase is finished, and says "Between blocks" until then', async () => {
    const p = await finished({ each: 1 })
    expect(await programWeek()).not.toHaveProperty('newBlock')
    expect((await start({ programId: p.id, anchor: null })).status).toBe(409)
    expect(await anchorOf(p.id)).toBeNull()

    await make.workout(p.sessions[0], 'Push', 2)
    await make.workout(p.sessions[1], 'Pull', 1)
    expect(await programWeek()).toMatchObject({
      blockComplete: true, newBlock: { programId: p.id, anchor: null, phaseName: 'Accumulation' },
    })
    expect(await weights()).toMatchObject({ phaseName: 'Between blocks', cycleLabel: null })
    const tab = await meta()
    expect(tab.phaseStatus).toMatchObject({ blockComplete: true, isDeloadActive: false, phase: { phaseType: 'accessory' } })
  })

  it('leaves the phase count out of the day’s summary between blocks', async () => {
    const p = await finished()
    await make.workout(p.sessions[0], 'Push', 0)
    const { POST } = await import('@/app/api/daily-digest/route')
    const { digest } = await (await POST(new NextRequest('http://t/api/daily-digest', { method: 'POST' }))).json()
    expect(digest).toMatch(/Push/)
    expect(digest).not.toMatch(/phase/)
  })

  it('trains ordinary sessions between blocks on a set that ends in its deload', async () => {
    const own = await make.phaseSet([['Volume', 'normal', 1], ['Deload', 'deload', 1]])
    await finished({ phaseSet: own })
    const tab = await meta()
    expect(tab.phaseStatus).toMatchObject({ blockComplete: true, isDeloadActive: false, phase: { name: 'Volume', phaseType: 'normal' } })
    expect((await programWeek()).newBlock.phaseName).toBe('Volume')
  })

  it('waits for every session being trained, not only the one up next', async () => {
    const own = await make.phaseSet([['Volume', 'normal', 2], ['Deload', 'deload', 1]])
    const p = await make.program({ set: own })
    const [push, pull] = p.sessions
    // Push 3 of 3 with one extra, Pull 2 of 3: Pull has not had its deload.
    for (const [session, name, day] of [[push, 'Push', 9], [pull, 'Pull', 8], [push, 'Push', 7], [push, 'Push', 6], [pull, 'Pull', 5]] as const) {
      await make.workout(session, name, day)
    }
    expect(await programWeek()).not.toHaveProperty('newBlock')
    expect((await start({ programId: p.id, anchor: null })).status).toBe(409)
    await make.workout(pull, 'Pull', 4)
    expect(await programWeek()).toHaveProperty('newBlock')
    await make.workout(push, 'Push', 3)
    expect(await programWeek()).toHaveProperty('newBlock')
  })

  it('does not wait for a session that has been removed from the program', async () => {
    const p = await make.program({ set, sessions: ['Push', 'Pull', 'Legs'] })
    await make.workout(p.sessions[2], 'Legs', 9)
    for (const day of [8, 6]) await make.workout(p.sessions[0], 'Push', day)
    for (const day of [7, 5]) await make.workout(p.sessions[1], 'Pull', day)
    expect(await programWeek()).not.toHaveProperty('newBlock')
    await pool.query(`UPDATE program_sessions SET deleted_at = now() WHERE id = $1`, [p.sessions[2]])
    expect(await programWeek()).toHaveProperty('newBlock')
  })

  it('takes the offer back when a workout the block needed is deleted', async () => {
    const p = await finished()
    expect(await programWeek()).toHaveProperty('newBlock')
    await pool.query(`UPDATE workout_sessions SET deleted_at = now() WHERE id = (
      SELECT id FROM workout_sessions WHERE user_id = $1 AND session_id = $2 ORDER BY started_at DESC LIMIT 1)`, [U, p.sessions[1]])
    expect(await programWeek()).not.toHaveProperty('newBlock')
  })

  it('moves only the block’s start', async () => {
    const p = await finished()
    const before = await stored()
    const { newBlock } = await programWeek()
    const res = await start({ programId: newBlock.programId, anchor: newBlock.anchor })
    expect(res.status).toBe(200)
    expect(await anchorOf(p.id)).toBe(res.body.anchor)
    expect(await stored()).toEqual(before)
    const week = await programWeek()
    expect(week).toMatchObject({ phaseName: 'Accumulation', cycleCurrent: 1, blockComplete: false, sessionsCount: 0 })
    expect(week).not.toHaveProperty('newBlock')
    expect((await weights()).cycleLabel).toBe('C1/1')
  })

  it.each([['with no earlier start', null], ['with an earlier start', noon(40).toISOString()]])(
    'does it once for a double tap, a retry or a second phone (%s)', async (_label, earlier) => {
      const p = await finished()
      await pool.query(`UPDATE programs SET cycle_anchor_at = $2 WHERE id = $1`, [p.id, earlier])
      const body = { programId: p.id, anchor: (await programWeek()).newBlock.anchor }
      // Both sends are held at the write until each has passed the route's own checks, so only the write's
      // compare can refuse one.
      const write = repo.startNewBlock.bind(repo)
      let arrived = 0
      let release!: () => void
      const bothArrived = new Promise<void>(resolve => { release = resolve })
      const held = vi.spyOn(repo, 'startNewBlock').mockImplementation(async (...args) => {
        if (++arrived === 2) release()
        await bothArrived
        return write(...args)
      })
      const both = await Promise.all([start(body), start(body)])
      held.mockRestore()
      expect(arrived).toBe(2)
      expect(both.map(r => r.status).sort()).toEqual([200, 409])
      const moved = await anchorOf(p.id)
      expect(moved).toBe(both.find(r => r.status === 200)!.body.anchor)
      const retry = await start(body)
      expect(retry).toMatchObject({ status: 409, body: { anchor: moved } })
      expect(await anchorOf(p.id)).toBe(moved)
    })

  it('starts a block over a stored start that has microseconds, which the phone cannot send back', async () => {
    const p = await finished()
    await pool.query(`UPDATE programs SET cycle_anchor_at = $2::timestamptz + interval '123456 microseconds' WHERE id = $1`, [p.id, noon(40)])
    const { newBlock } = await programWeek()
    expect(newBlock.anchor).toMatch(/\.123Z$/)
    expect((await start({ programId: p.id, anchor: newBlock.anchor })).status).toBe(200)
  })

  it('offers it 14 days after one session finished, with the next workout still inside its block', async () => {
    const p = await make.program({ set })
    for (const day of [18, 16]) await make.workout(p.sessions[0], 'Push', day)
    await make.workout(p.sessions[1], 'Pull', 17)
    const week = await programWeek()
    expect(week).toMatchObject({ blockComplete: false, newBlock: { programId: p.id } })
    expect((await start({ programId: p.id, anchor: week.newBlock.anchor })).status).toBe(200)
  })

  it('refuses the write itself when the start has moved, or the program is not this person’s', async () => {
    const p = await finished()
    const at = new Date()
    expect(await repo.startNewBlock(STRANGER, p.id, null, at)).toBe(false)
    expect(await repo.startNewBlock(U, p.id, noon(3).toISOString(), at)).toBe(false)
    expect(await anchorOf(p.id)).toBeNull()
    expect(await repo.startNewBlock(U, p.id, null, at)).toBe(true)
    expect(await repo.startNewBlock(U, p.id, null, new Date(at.getTime() + 1000))).toBe(false)
    expect(await anchorOf(p.id)).toBe(at.toISOString())
  })

  it('refuses a program that is not the active one, and a body it cannot read', async () => {
    const p = await finished()
    const other = await make.program({ name: 'Other', active: false, set })
    expect((await start({ programId: other.id, anchor: null })).status).toBe(409)
    expect((await start({ programId: p.id })).status).toBe(400)
    expect((await start({ programId: p.id, anchor: 'yesterday' })).status).toBe(400)
    expect(await anchorOf(other.id)).toBeNull()
  })

  it.each(['manual', 'ai_dynamic'])('offers and writes nothing for a %s program', async mode => {
    const p = await make.program({ set, mode })
    for (const day of [8, 6, 4, 2]) await make.workout(p.sessions[0], 'Push', day)
    expect(await programWeek()).not.toHaveProperty('newBlock')
    expect((await start({ programId: p.id, anchor: null })).status).toBe(409)
    expect(await repo.startNewBlock(U, p.id, null, new Date())).toBe(false)
    expect(await anchorOf(p.id)).toBeNull()
  })

  it('does not offer it while the block’s last workout is under way', async () => {
    const p = await finished({ each: 1 })
    await make.workout(p.sessions[0], 'Push', 2)
    const last = await make.workout(p.sessions[1], 'Pull', 0)
    await pool.query(`UPDATE workout_sessions SET completed_at = NULL WHERE id = $1`, [last])
    expect(await programWeek()).not.toHaveProperty('newBlock')
    await pool.query(`UPDATE workout_sessions SET completed_at = started_at WHERE id = $1`, [last])
    expect(await programWeek()).toHaveProperty('newBlock')
  })

  it('counts from the tap: one trained just before local midnight stays out, just after counts', async () => {
    const p = await finished()
    const midnight = dateStrMidnightInTz(TODAY, TZ)
    expect(await repo.startNewBlock(U, p.id, null, midnight)).toBe(true)
    const before = await make.workout(p.sessions[0], 'Push', 1)
    await pool.query(`UPDATE workout_sessions SET started_at = $2 WHERE id = $1`, [before, new Date(midnight.getTime() - 60_000)])
    const after = await make.workout(p.sessions[1], 'Pull', 0)
    await pool.query(`UPDATE workout_sessions SET started_at = $2 WHERE id = $1`, [after, new Date(midnight.getTime() + 60_000)])
    expect(Object.fromEntries((await repo.getProgramPhaseState(U, p.id)).sessionCounts)).toEqual({ [p.sessions[1]]: 1 })
  })

  describe('the start worked out from history again (#5320)', () => {
    const counts = async (id: string) => Object.fromEntries((await repo.getProgramPhaseState(U, id)).sessionCounts)
    /** Two sessions, Build 2 and Deload 1 (a 6-workout block), 10 workouts trained, then a new block by hand. */
    const startedByHand = async () => {
      const p = await make.program({ set: await make.phaseSet([['Build', 'normal', 2], ['Deload', 'deload', 1]]) })
      for (let day = 15; day >= 6; day--) await make.workout(p.sessions[day % 2], day % 2 ? 'Pull' : 'Push', day)
      const at = noon(5)
      expect(await repo.startNewBlock(U, p.id, null, at)).toBe(true)
      return { ...p, at }
    }

    it('keeps a block started by hand, with nothing trained in it and part-way through', async () => {
      const p = await startedByHand()
      await repo.autoRecalibrateCycleAnchor(U, p.id)
      expect(await counts(p.id)).toEqual({})
      expect(await anchorOf(p.id)).toBe(p.at.toISOString())
      await make.workout(p.sessions[0], 'Push', 4)
      await make.workout(p.sessions[1], 'Pull', 3)
      await make.workout(p.sessions[0], 'Push', 2)
      await repo.autoRecalibrateCycleAnchor(U, p.id)
      expect(await counts(p.id)).toEqual({ [p.sessions[0]]: 2, [p.sessions[1]]: 1 })
      expect(await anchorOf(p.id)).toBe(p.at.toISOString())
    })

    it('counts whole blocks from that start, not from the program’s first workout', async () => {
      const p = await startedByHand()
      // 7 since the tap: one block of 6 and one more. Counted from the first workout, 17 would leave 5.
      for (const [i, hour] of [0, 1, 2, 3, 4, 5, 6].entries()) {
        const id = await make.workout(p.sessions[i % 2], i % 2 ? 'Pull' : 'Push', 1)
        await pool.query(`UPDATE workout_sessions SET started_at = started_at + $2 * interval '1 hour' WHERE id = $1`, [id, hour])
      }
      await repo.autoRecalibrateCycleAnchor(U, p.id)
      expect(await counts(p.id)).toEqual({ [p.sessions[0]]: 1 })
    })

    it('keeps it when the program leaves automatic and comes back, and when its phase set changes', async () => {
      const p = await startedByHand()
      await make.workout(p.sessions[0], 'Push', 4)
      await repo.updateProgramPhaseSettings(p.id, U, { phaseMode: 'manual' })
      await repo.updateProgramPhaseSettings(p.id, U, { phaseMode: 'automatic', phaseSetId: set })
      expect(await counts(p.id)).toEqual({ [p.sessions[0]]: 1 })
    })
  })

  describe('logged sets', () => {
    let core: typeof import('@trainingai/shared/workout/log-exercise-core')
    beforeAll(async () => { core = await import('@trainingai/shared/workout/log-exercise-core') })
    const log = async (session: string, workoutSessionId: string, daysAgo: number, weight = 60) => {
      await core.logExerciseWithRepo(repo, U, {
        sessionName: 'Push', sessionId: session, exercise: 'Push lift', workoutSessionId, localDate: shiftDateStr(TODAY, -daysAgo),
        exerciseLogId: randomUUID(), setLogIds: [randomUUID()], weights: [weight], sets: 1, reps: [8],
        workoutStartedAt: noon(daysAgo).getTime() - 600_000, setEndTimes: [noon(daysAgo).getTime() - 60_000], muscleGroups: ['chest'],
      } as never, TZ)
      return (await pool.query(
        `SELECT ws.phase_type, ws.is_early_deload, el.estimated_1rm::float AS e1rm, el.exercise_deloaded
           FROM workout_sessions ws JOIN exercise_logs el ON el.workout_session_id = ws.id
          WHERE ws.id = $1 ORDER BY el.logged_at DESC`, [workoutSessionId])).rows
    }

    it('between blocks is a full workout with an estimate, on a set that ends in its deload too', async () => {
      const own = await make.phaseSet([['Volume', 'normal', 1], ['Deload', 'deload', 1]])
      const p = await finished({ phaseSet: own })
      const [row] = await log(p.sessions[0], randomUUID(), 0)
      expect(row).toMatchObject({ phase_type: 'normal', is_early_deload: false, exercise_deloaded: false })
      expect(row.e1rm).toBeGreaterThan(0)
    })

    it('a workout begun before the tap keeps its phase and is not counted in the new block', async () => {
      const p = await finished()
      const open = randomUUID()
      expect((await log(p.sessions[0], open, 0))[0].phase_type).toBe('accessory')
      const { newBlock } = await programWeek()
      expect((await start({ programId: p.id, anchor: newBlock.anchor })).status).toBe(200)
      expect((await log(p.sessions[0], open, 0)).map(r => r.phase_type)).toEqual(['accessory', 'accessory'])
      expect((await repo.getProgramPhaseState(U, p.id)).sessionCounts.size).toBe(0)
    })

    it('one held from before the tap and uploaded after it is not counted in the new block', async () => {
      const p = await finished()
      await start({ programId: p.id, anchor: null })
      const [row] = await log(p.sessions[0], randomUUID(), 1)
      // It takes the phase the program stands at now: the first one, a full workout with its estimate.
      expect(row.phase_type).toBe('normal')
      expect(row.e1rm).toBeGreaterThan(0)
      expect((await programWeek())).toMatchObject({ sessionsCount: 0, cycleCurrent: 1 })
    })
  })
})
