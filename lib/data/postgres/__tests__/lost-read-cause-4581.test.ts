// #4581, fix round 1, item 3 — a lost read is held only when its CAUSE passes.
//
// A read that fails the same way every time (a missing column after a bad deploy, a code bug) must not be
// held for ever: refused, a set is counted against the outbox's five attempts and then set aside, and the
// server never stores it. For that case the write is stored without the state, as it was before #4581, and
// reported; for a transient cause (a dropped connection, a timeout) it stays a retryable refusal.
//
// Real Postgres, real adapter, made-up accounts. Only `getSessionPeriodization` is made to reject.
import { readFileSync } from 'node:fs'
import { describe, it, expect, vi } from 'vitest'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { todayInTz } from '@trainingai/shared/date-utils'
import { STORED_WITHOUT_READ_WARNING } from '@trainingai/shared/errors'
import { lostReadWorld, TZ, TRANSIENT, DETERMINISTIC } from '@/lib/__tests__/helpers/lost-read-4581'

vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const canRun = !!process.env.DATABASE_URL
const DAY = todayInTz(TZ)
holdClockAtMiddayOf(DAY, TZ)

describe.skipIf(!canRun)('what a lost read does depends on why it was lost (#4581)', () => {
  const W = lostReadWorld('0045814000', {
    base: { kind: 'ai_dynamic', state: { phase: 'baseline', baselineComplete: false } },
    norm: { kind: 'ai_dynamic', state: { phase: 'accumulation', baselineComplete: true } },
  })

  const stored = (a: { warnings?: { id: string; domain: string; date: string; warning: string }[] }) => (a.warnings ?? []).filter(w => w.warning === STORED_WITHOUT_READ_WARNING)
  const logMutation = (who: 'base' | 'norm', p: object) => ({ id: `m-${who}`, domain: 'workout_log', date: DAY, payload: p }) as never

  it('a transient cause through the real push: a retryable answer, nothing stored', async () => {
    const p = W.payload('base')
    const before = await W.dump('base')
    W.loseRead(1, TRANSIENT)
    const answer = await W.repo.pushMutations(W.U.base, [logMutation('base', p)])
    expect(answer).toMatchObject({ processed: 0, errors: [{ id: 'm-base', domain: 'workout_log', retryable: true }] })
    expect(await W.dump('base')).toEqual(before)
  })

  it('a deterministic cause through the real push: not a retryable answer; the set is stored without the state and says so', async () => {
    const p = W.payload('base')
    W.loseRead(Infinity, DETERMINISTIC)
    const answer = await W.repo.pushMutations(W.U.base, [logMutation('base', p)])
    expect(answer.errors).toEqual([])
    expect(answer.processed).toBe(1)
    expect(stored(answer)).toEqual([{ id: 'm-base', domain: 'workout_log', date: DAY, warning: STORED_WITHOUT_READ_WARNING }])
    // What the write stored before #4581 for this case: the set is there, filed under no phase.
    expect(await W.count('base', 'exercise_logs')).toBe(1)
    expect(await W.phaseTypes('base')).toEqual([{ phase_type: null }])
  })

  it('a deterministic cause on a finish: the workout is finished and counted, not held, and the answer says it went on without the state', async () => {
    const p = W.payload('norm')
    await W.log('norm', p)
    W.loseRead(Infinity, DETERMINISTIC)
    const answer = await W.repo.pushMutations(W.U.norm, [
      { id: 'f', domain: 'complete_workout', date: DAY, payload: { workoutSessionId: p.workoutSessionId, completedAtMs: Date.now() } } as never,
    ])
    expect(answer).toMatchObject({ processed: 1, errors: [] })
    expect(stored(answer).map(w => w.id)).toEqual(['f'])
    expect(await W.completedAt(p.workoutSessionId as string)).not.toBeNull()
  })

  it('a healthy write carries no warning', async () => {
    const answer = await W.repo.pushMutations(W.U.base, [logMutation('base', W.payload('base'))])
    expect(answer).toMatchObject({ processed: 1, errors: [] })
    expect(stored(answer)).toEqual([])
  })

  it('what refusing a deterministic cause would have done: the outbox counts it, so five tries set the set aside and the server never stores it', async () => {
    // The typed error with a deterministic cause is NOT retryable, so were the core to throw it here the
    // phone would count each answer against MAX_MUTATION_ATTEMPTS. That is why the core does not throw it.
    const { LostReadError } = await import('@trainingai/shared/errors')
    const { isRetryableWriteError } = await import('@trainingai/shared/sync/retryable-error')
    expect(isRetryableWriteError(new LostReadError('The session phase', DETERMINISTIC()))).toBe(false)
    expect(isRetryableWriteError(new LostReadError('The session phase', TRANSIENT()))).toBe(true)
  })

  it('the answer the phone receives for a held set is the one its test reads from mobile/tests/fixtures', async () => {
    // The phone-side test (mobile/tests/lost-read-refusal-held-4581.test.ts) feeds the phone's parser THIS
    // answer, so it fails here, not silently there, if the server stops sending `retryable` or changes its text.
    const fixture = JSON.parse(readFileSync(new URL('../../../../mobile/tests/fixtures/lost-read-push-answer-4581.json', import.meta.url), 'utf8'))
    W.loseRead(1, TRANSIENT)
    const answer = await W.repo.pushMutations(W.U.base, [{ id: 'm-fixture', domain: 'workout_log', date: '2026-12-01', payload: W.payload('base') } as never])
    expect(answer).toEqual(fixture)
  })
})
