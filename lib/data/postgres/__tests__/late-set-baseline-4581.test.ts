// #4581, review round 2 — the order a workout's writes arrive in must not decide whether a baseline completes.
//
// The WebView app posts each set and the finish straight to their routes and queues whatever is refused. So a
// first set held by a lost read (or lost on the way) is followed by a later set and the finish, and lands
// afterwards in a workout already finished: the finish copied one anchor, nothing ran the baseline step
// again, and the person had to train another baseline session. Before #4581 a lost read on that first set
// was swallowed and the baseline completed, so holding the set made that case worse than it was.
// Now a set that lands in a finished baseline workout runs the step again.
//
// Real Postgres, real adapter, made-up accounts, a control account whose writes arrived in order.
import { describe, it, expect, vi } from 'vitest'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { todayInTz } from '@trainingai/shared/date-utils'
import { isLostReadError } from '@trainingai/shared/errors'
import { lostReadWorld, TZ, TRANSIENT, DETERMINISTIC } from '@/lib/__tests__/helpers/lost-read-4581'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const DAY = todayInTz(TZ)
holdClockAtMiddayOf(DAY, TZ)

const BENCH = 'Lost Read Bench 4581'
const ROW = 'Lost Read Row 4581'

describe.skipIf(!canRun)('a set that lands after its workout was finished (#4581)', () => {
  const lifts = [BENCH, ROW]
  const baseline = { kind: 'ai_dynamic', lifts, state: { phase: 'baseline', baselineComplete: false } } as const
  const normal = { kind: 'ai_dynamic', lifts, state: { phase: 'accumulation', baselineComplete: true } } as const
  const W = lostReadWorld('0045816000', {
    base: baseline, ctrl: baseline, norm: normal, normCtrl: normal,
    fixed: { kind: 'manual', lifts, state: { phase: 'baseline', baselineComplete: false } },
  })
  type Who = (typeof W.names)[number]

  const workout = (who: Who) => {
    const a = W.payload(who, { exercise: BENCH })
    const ws = a.workoutSessionId as string
    const b = W.payload(who, { workoutSessionId: ws, exercise: ROW, weights: [60], reps: [10] })
    return { ws, a, b }
  }
  const inOrder = async (who: Who) => {
    const w = workout(who)
    await W.log(who, w.a); await W.log(who, w.b); await W.finish(who, w.ws)
    await W.settle()
    return w
  }
  const state = async (who: Who) => {
    const r = await W.periodization(who)
    return {
      phase: r.phase, baseline_complete: r.baseline_complete, sessions_in_phase: r.sessions_in_phase,
      anchors: Object.values(r.baseline_1rm ?? {}).map(v => JSON.stringify(v)).sort(), ran: r.last_session_ran_prescription,
      userStats: await W.userStats(who),
    }
  }
  const sameAsControl = async (who: Who, control: Who) => {
    expect(await W.shape(who)).toEqual(await W.shape(control))
    expect(await state(who)).toEqual(await state(control))
  }
  const baselineDone = async (who: Who) => {
    const p = await W.periodization(who)
    expect(Object.keys(p.baseline_1rm)).toHaveLength(2)
    expect(p).toMatchObject({ phase: 'accumulation', baseline_complete: true })
  }

  it('the first set refused by a lost read, the second set and the finish sent straight through, the first set sent again: the baseline completes as if nothing failed', async () => {
    await inOrder('ctrl')
    const w = workout('base')
    W.loseRead(1, TRANSIENT)
    await expect(W.log('base', w.a)).rejects.toSatisfy(isLostReadError)
    await W.log('base', w.b)
    await W.finish('base', w.ws)
    await W.settle()
    // Where the finish alone leaves it: one anchor, still in baseline.
    expect(await W.periodization('base')).toMatchObject({ phase: 'baseline', baseline_complete: false })
    await W.log('base', w.a)
    await sameAsControl('base', 'ctrl')
    await baselineDone('base')
  })

  it('the first set lost on the way (no read failed at all) and sent after the finish: the same', async () => {
    await inOrder('ctrl')
    const w = workout('base')
    await W.log('base', w.b)
    await W.finish('base', w.ws)
    await W.settle()
    await W.log('base', w.a)
    await sameAsControl('base', 'ctrl')
    await baselineDone('base')
  })

  it('the first set held in a push of its own while the rest goes straight through, then pushed again: the same', async () => {
    await inOrder('ctrl')
    const w = workout('base')
    const push = () => W.repo.pushMutations(W.U.base, [{ id: 'a', domain: 'workout_log', date: DAY, payload: w.a } as never])
    W.loseRead(1, TRANSIENT)
    expect(await push()).toMatchObject({ processed: 0, errors: [{ id: 'a', retryable: true }] })
    await W.log('base', w.b)
    await W.finish('base', w.ws)
    await W.settle()
    expect(await push()).toMatchObject({ processed: 1, errors: [] })
    await sameAsControl('base', 'ctrl')
    await baselineDone('base')
  })

  it('the late set sent twice stores it once and changes nothing the second time', async () => {
    const w = workout('base')
    await W.log('base', w.b); await W.finish('base', w.ws); await W.settle()
    await W.log('base', w.a)
    const once = [await W.shape('base'), await state('base')]
    const write = vi.spyOn(W.repo, 'recordBaselineAnchors')
    await W.log('base', w.a)
    expect(write).not.toHaveBeenCalled() // the baseline is complete: nothing left to write
    write.mockRestore()
    expect([await W.shape('base'), await state('base')]).toEqual(once)
    expect(await W.count('base', 'exercise_logs')).toBe(2)
  })

  it('the late set\'s own read lost for a reason that passes: refused with nothing stored, and the resend completes the baseline', async () => {
    await inOrder('ctrl')
    const w = workout('base')
    await W.log('base', w.b); await W.finish('base', w.ws); await W.settle()
    const before = await W.dump('base')
    W.loseRead(1, TRANSIENT)
    await expect(W.log('base', w.a)).rejects.toSatisfy(isLostReadError)
    expect(await W.dump('base')).toEqual(before)
    await W.log('base', w.a)
    await sameAsControl('base', 'ctrl')
  })

  it('the late set\'s own read failing the same way every time: the set is stored and says it went on without the read', async () => {
    const w = workout('base')
    await W.log('base', w.b); await W.finish('base', w.ws); await W.settle()
    W.loseRead(Infinity, DETERMINISTIC)
    const answer = await W.log('base', w.a)
    expect(answer.phaseReadSkipped).toBe(true)
    expect(await W.count('base', 'exercise_logs')).toBe(2)
    W.heal()
    expect(await W.periodization('base')).toMatchObject({ phase: 'baseline', baseline_complete: false })
  })

  it('a failure of the baseline write that passes is thrown, so the set is sent again and the step runs then', async () => {
    await inOrder('ctrl')
    const w = workout('base')
    await W.log('base', w.b); await W.finish('base', w.ws); await W.settle()
    const write = vi.spyOn(W.repo, 'recordBaselineAnchors').mockRejectedValueOnce(TRANSIENT())
    await expect(W.log('base', w.a)).rejects.toThrow('connection terminated')
    write.mockRestore()
    expect(await W.count('base', 'exercise_logs')).toBe(2) // the set itself was stored
    await W.log('base', w.a)
    await sameAsControl('base', 'ctrl')
  })

  it('a normal week reads nothing for a late set and ends where an in-order workout does', async () => {
    await inOrder('normCtrl')
    const w = workout('norm')
    await W.log('norm', w.b); await W.finish('norm', w.ws); await W.settle()
    const reads = W.loseRead(Infinity, TRANSIENT) // any read of the state would refuse the set
    await W.log('norm', w.a)
    expect(reads).not.toHaveBeenCalled()
    W.heal()
    await sameAsControl('norm', 'normCtrl')
  })

  it('a set in order reads the state once (the first set) and the baseline write stays the finish\'s', async () => {
    const w = workout('base')
    const reads = W.loseRead(0)
    const write = vi.spyOn(W.repo, 'recordBaselineAnchors')
    await W.log('base', w.a); await W.log('base', w.b)
    expect(reads).toHaveBeenCalledTimes(1)
    expect(write).not.toHaveBeenCalled()
    await W.finish('base', w.ws); await W.settle()
    expect(write).toHaveBeenCalledTimes(1)
    write.mockRestore()
  })

  it('a program that is not AI-planned reads and writes nothing for a late set', async () => {
    const w = workout('fixed')
    await W.pool.query(`INSERT INTO workout_sessions (id, user_id, session_id, session_name, started_at, completed_at, phase_type) VALUES ($1,$2,$3,'Upper', now() - interval '1 hour', now(), 'baseline')`,
      [w.ws, W.U.fixed, W.prog.fixed.session])
    const reads = W.loseRead(Infinity, TRANSIENT)
    const write = vi.spyOn(W.repo, 'recordBaselineAnchors')
    await W.log('fixed', w.a)
    expect(reads).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    write.mockRestore()
  })
})

// Review round 3: the copy that lands late can be an OLD one. It may fill an anchor that is missing; it must
// never replace one stored since, and never feed a baseline that began after its workout was finished.
describe.skipIf(!canRun)('a late set fills what is missing and replaces nothing (#4581)', () => {
  const PRESS = 'Lost Read Press 4581'
  // Three lifts, so two anchored ones leave the baseline incomplete across two workouts.
  const W = lostReadWorld('0045818000', {
    base: { kind: 'ai_dynamic', lifts: [BENCH, ROW, PRESS], state: { phase: 'baseline', baselineComplete: false } },
  })
  const anchors = async () => {
    const r = await W.periodization('base')
    const [bench, row, press] = W.prog.base.exerciseIds.map(id => (r.baseline_1rm ?? {})[id]?.kg ?? null)
    return { bench, row, press, phase: r.phase, complete: r.baseline_complete }
  }
  const set = (ws: string, exercise: string, weight: number) => W.payload('base', { workoutSessionId: ws, exercise, weights: [weight], reps: [8] })

  it('an old set sent again after a newer workout re-measured the lift leaves the newer anchor alone', async () => {
    const w1 = crypto.randomUUID(); const w2 = crypto.randomUUID()
    const oldBench = set(w1, BENCH, 80)
    await W.log('base', oldBench); await W.log('base', set(w1, ROW, 60)); await W.finish('base', w1); await W.settle()
    await W.log('base', set(w2, BENCH, 100)); await W.finish('base', w2); await W.settle()
    const before = await anchors()
    expect(before).toMatchObject({ phase: 'baseline', complete: false, press: null })
    expect(before.bench).toBeGreaterThan(100) // the newer workout's estimate
    await W.log('base', oldBench) // the first workout's bench set, sent again
    expect(await anchors()).toEqual(before)
  })

  it('a first set that lands late fills its own missing anchor and keeps another lift\'s newer one', async () => {
    const w1 = crypto.randomUUID(); const w2 = crypto.randomUUID()
    await W.log('base', set(w1, ROW, 60)); await W.finish('base', w1); await W.settle() // the bench set of w1 is still on the phone
    await W.log('base', set(w2, ROW, 90)); await W.finish('base', w2); await W.settle()
    const before = await anchors()
    expect(before.bench).toBeNull()
    await W.log('base', set(w1, BENCH, 80))
    const after = await anchors()
    expect(after.bench).toBeGreaterThan(80)
    expect(after).toEqual({ ...before, bench: after.bench })
  })

  it('a workout finished before the baseline began again feeds nothing into the new baseline', async () => {
    const w1 = crypto.randomUUID()
    const bench = set(w1, BENCH, 80)
    await W.log('base', bench); await W.log('base', set(w1, ROW, 60)); await W.finish('base', w1); await W.settle()
    // The baseline starts over after that workout: no anchors, a new phase start.
    await W.pool.query(
      `UPDATE session_periodization SET baseline_1rm = '{}'::jsonb, baseline_complete = false, phase = 'baseline',
         phase_started_at = (SELECT completed_at + interval '1 second' FROM workout_sessions WHERE id = $2)
       WHERE user_id = $1`, [W.U.base, w1])
    const reads = W.loseRead(Infinity, TRANSIENT) // a read of the state would refuse the set
    const write = vi.spyOn(W.repo, 'recordBaselineAnchors')
    await W.log('base', bench)
    expect(reads).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    write.mockRestore(); W.heal()
    expect(await anchors()).toEqual({ bench: null, row: null, press: null, phase: 'baseline', complete: false })
  })
})

describe.skipIf(!canRun)('what the log asks about the session and the workout, in one statement (#4581)', () => {
  const W = lostReadWorld('0045817000', {
    mine: { kind: 'ai_dynamic', state: { phase: 'baseline', baselineComplete: false } },
    theirs: { kind: 'ai_dynamic', state: { phase: 'baseline', baselineComplete: false } },
  })
  const row = (who: 'mine' | 'theirs', over: { completed?: boolean; phase?: string | null; deleted?: boolean; session?: string | null } = {}) => {
    const id = crypto.randomUUID()
    return W.pool.query(
      `INSERT INTO workout_sessions (id, user_id, session_id, session_name, started_at, completed_at, phase_type, deleted_at)
       VALUES ($1,$2,$3,'Upper', now() - interval '1 hour', $4, $5, $6)`,
      [id, W.U[who], over.session === undefined ? W.prog[who].session : over.session, over.completed ? new Date() : null,
        over.phase === undefined ? 'baseline' : over.phase, over.deleted ? new Date() : null]).then(() => id)
  }
  const ask = (workoutSessionId?: string, session = W.prog.mine.session) => W.repo.getProgramSessionContext(W.U.mine, session, workoutSessionId)

  it('another person\'s session is not known; a malformed id is not known', async () => {
    expect(await ask(undefined, W.prog.theirs.session)).toBeNull()
    expect(await ask(undefined, 'not-an-id')).toBeNull()
    expect(await ask()).toEqual({ programId: expect.any(String), phaseMode: 'ai_dynamic', workoutSessionExists: false, workoutFinishedInBaseline: false })
  })

  it('the workout counts as stored only when it is this person\'s and not deleted', async () => {
    expect((await ask(await row('mine')))?.workoutSessionExists).toBe(true)
    expect((await ask(await row('theirs')))?.workoutSessionExists).toBe(false)
    expect((await ask(await row('mine', { deleted: true })))?.workoutSessionExists).toBe(false)
    expect((await ask(crypto.randomUUID()))?.workoutSessionExists).toBe(false)
    expect((await ask('not-an-id'))?.workoutSessionExists).toBe(false)
  })

  it('a finished baseline workout is this person\'s, this session\'s, finished, stored as baseline and not deleted', async () => {
    const late = async (id: string) => (await ask(id))?.workoutFinishedInBaseline
    expect(await late(await row('mine', { completed: true }))).toBe(true)
    expect(await late(await row('mine'))).toBe(false) // still open
    expect(await late(await row('mine', { completed: true, phase: null }))).toBe(false)
    expect(await late(await row('mine', { completed: true, phase: 'accumulation' }))).toBe(false)
    expect(await late(await row('mine', { completed: true, deleted: true }))).toBe(false)
    expect(await late(await row('mine', { completed: true, session: null }))).toBe(false) // not a workout of this session
    expect(await late(await row('theirs', { completed: true }))).toBe(false)
    // Finished before the session's current phase began (the baseline was started again since).
    const old = await row('mine', { completed: true })
    await W.pool.query(`UPDATE session_periodization SET phase_started_at = (SELECT completed_at + interval '1 second' FROM workout_sessions WHERE id = $2) WHERE user_id = $1`, [W.U.mine, old])
    expect(await late(old)).toBe(false)
    await W.pool.query(`UPDATE session_periodization SET phase_started_at = now() - interval '7 days' WHERE user_id = $1`, [W.U.mine])
    expect(await late(old)).toBe(true)
    // Only this person's own state decides: a row another account holds for the same session does not.
    await W.pool.query(
      `INSERT INTO session_periodization (user_id, program_session_id, phase, baseline_complete, sessions_in_phase, prescription_status, phase_started_at)
       VALUES ($1,$2,'baseline',false,0,'none', now() + interval '30 days')`, [W.U.theirs, W.prog.mine.session])
    expect(await late(old)).toBe(true)
    // Another person's workout, even one filed under this person's session.
    expect(await late(await row('theirs', { completed: true, session: W.prog.mine.session }))).toBe(false)
  })
})
