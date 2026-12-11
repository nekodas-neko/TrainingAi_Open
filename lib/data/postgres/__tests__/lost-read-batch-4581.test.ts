// #4581, fix round 1, item 2 — a finish never runs without a set the server just refused.
//
// `pushMutations` runs each item of a push on its own, and the WebView outbox sends up to five items per
// request. One push of [log A, log B, finish] with A's read lost once used to store B, finish the workout
// without A (one anchor, the baseline not completed) and, when the phone sent A again, store it into a
// workout nobody recomputes. Now the rest of that workout's items in the push are held with the same
// retryable answer, unrun, and the resend stores exactly what a push that never failed stores.
//
// Real Postgres, real adapter, made-up accounts, a control account that never failed.
import { describe, it, expect, vi } from 'vitest'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { todayInTz } from '@trainingai/shared/date-utils'
import { lostReadWorld, TZ } from '@/lib/__tests__/helpers/lost-read-4581'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const DAY = todayInTz(TZ)
holdClockAtMiddayOf(DAY, TZ)

const BENCH = 'Lost Read Bench 4581'
const ROW = 'Lost Read Row 4581'

describe.skipIf(!canRun)('one workout, one push: a held set holds the finish behind it (#4581)', () => {
  const lifts = [BENCH, ROW]
  const W = lostReadWorld('0045812000', {
    base: { kind: 'ai_dynamic', lifts, state: { phase: 'baseline', baselineComplete: false } },
    ctrl: { kind: 'ai_dynamic', lifts, state: { phase: 'baseline', baselineComplete: false } },
    norm: { kind: 'ai_dynamic', lifts, state: { phase: 'accumulation', baselineComplete: true } },
    normCtrl: { kind: 'ai_dynamic', lifts, state: { phase: 'accumulation', baselineComplete: true } },
  })
  type Who = (typeof W.names)[number]

  // [log A, log B, finish] for one workout of `who`, the way the phone sends a workout's three items.
  const workout = (who: Who) => {
    const base = W.payload(who)
    const ws = base.workoutSessionId as string
    const a = { ...base, exercise: BENCH }
    const b = W.payload(who, { workoutSessionId: ws, exercise: ROW, weights: [60], reps: [10] })
    return {
      ws,
      mutations: [
        { id: `${who}-a`, domain: 'workout_log', date: DAY, payload: a },
        { id: `${who}-b`, domain: 'workout_log', date: DAY, payload: b },
        { id: `${who}-f`, domain: 'complete_workout', date: DAY, payload: { workoutSessionId: ws, completedAtMs: Date.now() } },
      ] as never[],
    }
  }
  const stats = async (who: Who) => ({
    periodization: await (async () => {
      const r = await W.periodization(who)
      return r && { phase: r.phase, baseline_complete: r.baseline_complete, sessions_in_phase: r.sessions_in_phase, anchors: Object.values(r.baseline_1rm ?? {}).map(v => JSON.stringify(v)).sort(), ran: r.last_session_ran_prescription }
    })(),
    userStats: await W.userStats(who),
  })

  it.each([
    ['a baseline week', 'base', 'ctrl'],
    ['a normal week', 'norm', 'normCtrl'],
  ] as const)('%s: a held first set holds its sibling and the finish; the resend equals a push that never failed', async (_n, who, control) => {
    const w = workout(who); const c = workout(control)
    const before = await W.dump(who)
    W.loseRead(1)
    const first = await W.repo.pushMutations(W.U[who], w.mutations)
    // Every item of the workout came back held, none ran, and nothing was stored.
    expect(first.processed).toBe(0)
    expect(first.errors.map(e => [e.id, e.retryable])).toEqual(w.mutations.map(m => [(m as { id: string }).id, true]))
    await W.settle()
    expect(await W.dump(who)).toEqual(before)
    expect(await W.completedAt(w.ws)).toBeNull()

    // The phone sends them again, in order.
    expect(await W.repo.pushMutations(W.U[who], w.mutations)).toMatchObject({ processed: 3, errors: [] })
    expect(await W.repo.pushMutations(W.U[control], c.mutations)).toMatchObject({ processed: 3, errors: [] })
    await W.settle()
    expect(await W.shape(who)).toEqual(await W.shape(control))
    expect(await stats(who)).toEqual(await stats(control))
    expect(await W.count(who, 'exercise_logs')).toBe(2)
    expect(await W.completedAt(w.ws)).not.toBeNull()
    if (who === 'base') {
      const p = await W.periodization(who)
      expect(Object.keys(p.baseline_1rm)).toHaveLength(2) // both anchors
      expect(p).toMatchObject({ phase: 'accumulation', baseline_complete: true }) // and the phase moved on
    }
  })

  it('the same workout spelled in another letter case is still the same workout', async () => {
    const w = workout('base')
    const upper = (m: unknown) => { const x = m as { payload: { workoutSessionId: string } }; return { ...x, payload: { ...x.payload, workoutSessionId: x.payload.workoutSessionId.toUpperCase() } } as never }
    const sent = [w.mutations[0], upper(w.mutations[1]), upper(w.mutations[2])]
    W.loseRead(1)
    const answer = await W.repo.pushMutations(W.U.base, sent)
    expect(answer.processed).toBe(0)
    expect(answer.errors.map(e => [e.id, e.retryable])).toEqual([['base-a', true], ['base-b', true], ['base-f', true]])
    expect(await W.count('base', 'workout_sessions')).toBe(0)
  })

  it('a set refused for good (not a failure that passes) holds nothing behind it', async () => {
    const w = workout('norm')
    const real = W.repo.logExerciseAndSets.bind(W.repo)
    let first = true
    const write = vi.spyOn(W.repo, 'logExerciseAndSets').mockImplementation(((...a: Parameters<typeof real>) =>
      first ? (first = false, Promise.reject(new Error('made-up refusal'))) : real(...a)) as never)
    const answer = await W.repo.pushMutations(W.U.norm, w.mutations)
    write.mockRestore()
    expect(answer.errors.map(e => [e.id, e.retryable ?? false])).toEqual([['norm-a', false]])
    expect(answer.processed).toBe(2) // the second set and the finish ran, as they did before
    expect(await W.completedAt(w.ws)).not.toBeNull()
  })

  it('items of another workout and another domain in the same push are untouched', async () => {
    const w = workout('norm'); const other = workout('norm')
    const tail = { id: 'metrics', domain: 'body_metrics', date: DAY, payload: { weightKg: 80 } } as never
    W.loseRead(1)
    const answer = await W.repo.pushMutations(W.U.norm, [...w.mutations, ...other.mutations, tail])
    expect(answer.errors.map(e => e.id).sort()).toEqual(w.mutations.map(m => (m as { id: string }).id).sort())
    expect(answer.processed).toBe(4) // the other workout's three items and the body metrics row
    expect(await W.completedAt(other.ws)).not.toBeNull()
    expect(await W.completedAt(w.ws)).toBeNull()
  })
})
