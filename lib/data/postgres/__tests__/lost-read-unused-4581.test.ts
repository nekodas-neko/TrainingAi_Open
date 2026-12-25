// #4581, fix round 1, item 1 — a set or a finish is refused only for a read it uses.
//
// The set's periodization read decides the phase stored on the workout's session row, and only the write
// that CREATES that row uses it: every later set of the workout, and a set whose day log already holds the
// open session, takes the phase from the stored row and throws the read's answer away. A set whose workout
// belongs to a program that is not AI-planned has no such state at all, even when the person's active program
// is AI-planned. A lost read must not refuse any of those.
//
// Real Postgres, real adapter, made-up accounts. Only `getSessionPeriodization` is made to reject.
import { describe, it, expect, vi } from 'vitest'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { todayInTz } from '@trainingai/shared/date-utils'
import { isLostReadError } from '@trainingai/shared/errors'
import { lostReadWorld, TZ } from '@/lib/__tests__/helpers/lost-read-4581'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
holdClockAtMiddayOf(todayInTz(TZ), TZ)

describe.skipIf(!canRun)('a lost periodization read refuses only the write that uses it (#4581)', () => {
  const W = lostReadWorld('0045811000', {
    base: { kind: 'ai_dynamic', state: { phase: 'baseline', baselineComplete: false } },
    ctrl: { kind: 'ai_dynamic', state: { phase: 'baseline', baselineComplete: false } },
    mixed: { kind: 'ai_dynamic', state: { phase: 'accumulation', baselineComplete: true } },
    // A fixed program that is NOT the active one of `mixed` (whose active program is AI-planned).
    other: { kind: 'manual', inactive: true, of: 'mixed' },
    fixed: { kind: 'manual' },
    anch: { kind: 'ai_dynamic', lifts: ['Lost Read Bench 4581', 'Lost Read Row 4581'], state: { phase: 'baseline', baselineComplete: false } },
  })

  const second = (who: 'base' | 'ctrl', workoutSessionId: string) =>
    W.payload(who, { workoutSessionId, exercise: 'Lost Read Row 4581' })

  it('a later set of a workout whose row is stored is not refused: it takes the stored phase and makes no read', async () => {
    const a = W.payload('base'); const b = W.payload('ctrl')
    await W.log('base', a); await W.log('ctrl', b)
    W.loseRead(Infinity)
    await W.log('base', second('base', a.workoutSessionId as string))
    expect(W.reads()).toBe(0)
    W.heal()
    await W.log('ctrl', second('ctrl', b.workoutSessionId as string))
    expect(await W.phaseTypes('base')).toEqual([{ phase_type: 'baseline' }])
    expect(await W.shape('base')).toEqual(await W.shape('ctrl'))
    expect(await W.count('base', 'exercise_logs')).toBe(2)
  })

  it('a set with no workout id that finds the open session through the day log is not refused either', async () => {
    const open = (who: 'base' | 'ctrl') => W.payload(who, { workoutSessionId: undefined })
    await W.log('base', open('base')); await W.log('ctrl', open('ctrl'))
    W.loseRead(Infinity)
    await W.log('base', { ...open('base'), exercise: 'Lost Read Row 4581' })
    expect(W.reads()).toBe(0)
    W.heal()
    await W.log('ctrl', { ...open('ctrl'), exercise: 'Lost Read Row 4581' })
    expect(await W.count('base', 'workout_sessions')).toBe(1)
    expect(await W.phaseTypes('base')).toEqual([{ phase_type: 'baseline' }])
    expect(await W.shape('base')).toEqual(await W.shape('ctrl'))
  })

  it('the set that would CREATE the row still needs the read: lost, it is refused and nothing is stored', async () => {
    for (const noId of [false, true]) {
      const before = await W.dump('base')
      W.loseRead(Infinity)
      const err = await W.log('base', W.payload('base', noId ? { workoutSessionId: undefined } : {})).then(() => null, e => e)
      expect(isLostReadError(err)).toBe(true)
      expect(await W.dump('base')).toEqual(before)
      W.heal()
    }
  })

  it('a set of a program that is not AI-planned makes no read, even when the active program is AI-planned', async () => {
    W.loseRead(Infinity)
    const p = W.payload('mixed', { sessionId: W.prog.other.session })
    await expect(W.log('mixed', p)).resolves.toBeTruthy()
    expect(W.reads()).toBe(0)
    expect(await W.count('mixed', 'exercise_logs')).toBe(1)
    expect(await W.phaseTypes('mixed')).toEqual([{ phase_type: null }])
  })

  it('the same for a fixed program that has a program session (the log carries its session id)', async () => {
    W.loseRead(Infinity)
    await expect(W.log('fixed', W.payload('fixed'))).resolves.toBeTruthy()
    expect(W.reads()).toBe(0)
  })

  it('an AI-planned program of its own is still read for the set that creates the row', async () => {
    const spy = W.loseRead(0) // nothing lost: only counts the reads
    await W.log('mixed', W.payload('mixed'))
    expect(spy.mock.calls.length).toBe(1)
  })

  it('a finish of a workout of a program that is not AI-planned goes through when the state read fails, while an AI-planned program is active', async () => {
    const p = W.payload('mixed', { sessionId: W.prog.other.session })
    await W.log('mixed', p)
    W.loseRead(Infinity)
    await expect(W.finish('mixed', p.workoutSessionId as string)).resolves.toMatchObject({ alreadyCompleted: false })
    expect(await W.completedAt(p.workoutSessionId as string)).not.toBeNull()
  })

  it('a finish whose own program cannot be looked up after the read was lost is refused with nothing stored (held, not half done)', async () => {
    const p = W.payload('mixed', { sessionId: W.prog.other.session })
    await W.log('mixed', p)
    const before = await W.dump('mixed')
    W.loseRead(Infinity)
    const ctx = vi.spyOn(W.repo, 'getProgramSessionContext').mockRejectedValue(new Error('connection terminated unexpectedly'))
    const err = await W.finish('mixed', p.workoutSessionId as string).then(() => null, e => e)
    ctx.mockRestore()
    expect(isLostReadError(err)).toBe(true)
    expect(await W.dump('mixed')).toEqual(before)
    expect(await W.completedAt(p.workoutSessionId as string)).toBeNull()
  })

  // The statements a healthy write sends to the database. Measured on `main` with the same fixture; this
  // change must not send more on any path (the program lookup that replaced the ownership check is one
  // statement, as that was).
  describe('a healthy write sends no more statements than main did', () => {
    // Since #5124 a set takes the account row first in two transactions, the log's and the personal record's
    // (`lockAccountRow`: read the lock timeout, set it, lock the row, put the timeout back). Since #5206 the
    // log's also takes the workout row, inside the same bound, so it is one statement more. A finish now takes
    // both too and decides in one transaction (BEGIN, read and set the timeout, the two locks, put it back,
    // COMMIT: seven more), so that a set upload or an exercise delete of the same workout waits for it. The
    // account lock alone would not: two holders of `FOR KEY SHARE` do not wait for each other.
    const ACCOUNT_LOCKS = 2 * 4
    const WORKOUT_LOCK = 1
    const FINISH_LOCK = 4 + 3
    const MAIN = {
      firstSet: 30 + ACCOUNT_LOCKS + WORKOUT_LOCK, laterSet: 31 + ACCOUNT_LOCKS + WORKOUT_LOCK,
      noIdSet: 32 + ACCOUNT_LOCKS + WORKOUT_LOCK, finish: 9 + FINISH_LOCK,
    }
    it('counts', async () => {
      const a = W.payload('base')
      const firstSet = await W.countQueries(() => W.log('base', a))
      const laterSet = await W.countQueries(() => W.log('base', W.payload('base', { workoutSessionId: a.workoutSessionId, exercise: 'Lost Read Row 4581' })))
      const noId = (e: string) => W.payload('ctrl', { workoutSessionId: undefined, exercise: e })
      await W.log('ctrl', noId('Lost Read Bench 4581'))
      const noIdSet = await W.countQueries(() => W.log('ctrl', noId('Lost Read Row 4581')))
      const finish = await W.countQueries(() => W.finish('base', a.workoutSessionId as string))
      await W.settle()
            expect(firstSet).toBeLessThanOrEqual(MAIN.firstSet)
      expect(laterSet).toBeLessThanOrEqual(MAIN.laterSet)
      expect(noIdSet).toBeLessThanOrEqual(MAIN.noIdSet)
      expect(finish).toBeLessThanOrEqual(MAIN.finish)
    })
  })

  // The baseline step runs after the finish is stored, where a lost read could only be swallowed. It must use
  // the state the finish already read, not read again: an earlier session anchored the row, this one the bench,
  // and the baseline completes only if the step still sees the row's anchor.
  it('the baseline step works from the state the finish read, so a later lost read cannot make it under-judge', async () => {
    const [benchId, rowId] = W.prog.anch.exerciseIds
    void benchId
    await W.pool.query(`UPDATE session_periodization SET baseline_1rm = $2::jsonb WHERE user_id = $1`, [W.U.anch, JSON.stringify({ [rowId]: { kg: 90, source: 'amrap' } })])
    const p = W.payload('anch')
    await W.log('anch', p)
    W.loseRead(Infinity, undefined, 1) // the finish's own read runs for real; every read after it is lost
    await W.finish('anch', p.workoutSessionId as string)
    await W.settle()
    expect(W.reads()).toBe(1)
    const sp = await W.periodization('anch')
    expect(Object.keys(sp.baseline_1rm)).toHaveLength(2)
    expect(sp).toMatchObject({ phase: 'accumulation', baseline_complete: true })
  })
})
