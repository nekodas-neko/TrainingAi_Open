import { describe, it, expect, vi, beforeEach } from 'vitest'

const getWorkoutSessionById         = vi.fn()
// Q-473: the real implementation returns whether *this* call stamped `completed_at` — the guarded
// UPDATE's affected-row count. The mock must honour that, because it is now what decides
// idempotence; a mock returning undefined would make every completion look like a replay.
const isDeletedUnfinishedWorkout    = vi.fn(async () => false)
const completeWorkoutSession        = vi.fn<(id: string, userId: string, at: Date, pausedSec?: number) => Promise<boolean>>(async () => true)
const getWorkoutSessionProgramSessionId = vi.fn()
const updatePrescriptionStatus      = vi.fn(async () => {})
const incrementSessionsInPhase      = vi.fn(async () => {})
// Only the two fields the code under test reads; the real return is the whole periodization row.
const getSessionPeriodization       = vi.fn<() => Promise<{ prescriptionStatus: string; prescription: { id: string } | null } | null>>(async () => null)
const setLastSessionRanPrescription = vi.fn(async () => {})

vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    getWorkoutSessionById,
    isDeletedUnfinishedWorkout,
    completeWorkoutSession,
    getWorkoutSessionProgramSessionId,
    updatePrescriptionStatus,
    incrementSessionsInPhase,
    getSessionPeriodization,
    setLastSessionRanPrescription,
  }),
}))

import { completeWorkoutFromPayload, resolveCompletedAt } from '../complete-workout'

beforeEach(() => {
  getWorkoutSessionById.mockReset()
  completeWorkoutSession.mockReset().mockResolvedValue(true)
  getWorkoutSessionProgramSessionId.mockReset()
  updatePrescriptionStatus.mockClear()
  incrementSessionsInPhase.mockClear()
  getSessionPeriodization.mockReset().mockResolvedValue(null)
  setLastSessionRanPrescription.mockClear()
})

describe('completeWorkoutFromPayload', () => {
  it('completes a fresh session and consumes the prescription + increments the phase counter exactly once', async () => {
    getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt: new Date(), completedAt: null })
    getWorkoutSessionProgramSessionId.mockResolvedValue('ps-1')

    const result = await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1' })

    expect(result).toEqual({ alreadyCompleted: false, programSessionId: 'ps-1' })
    expect(completeWorkoutSession).toHaveBeenCalledTimes(1)
    expect(updatePrescriptionStatus).toHaveBeenCalledWith('u1', 'ps-1', 'consumed')
    expect(incrementSessionsInPhase).toHaveBeenCalledWith('u1', 'ps-1', 'ws-1')
  })

  it('is idempotent on replay: never double-consumes the prescription or double-increments the phase counter', async () => {
    getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt: new Date(), completedAt: new Date() })
    // The row is already stamped, so the guarded UPDATE matches nothing.
    completeWorkoutSession.mockResolvedValue(false)
    getWorkoutSessionProgramSessionId.mockResolvedValue('ps-1')

    const result = await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1' })

    expect(result).toEqual({ alreadyCompleted: true, programSessionId: 'ps-1' })
    // Re-stamping completed_at is harmless and still happens...
    expect(completeWorkoutSession).toHaveBeenCalledTimes(1)
    // ...but the one-shot side effects must not re-fire on a replay.
    expect(updatePrescriptionStatus).not.toHaveBeenCalled()
    expect(incrementSessionsInPhase).not.toHaveBeenCalled()
  })

  it('Q-473: a loser of a concurrent completion does not increment, even though its own read saw completedAt: null', async () => {
    // This is the shape that was measured: four simultaneous POSTs for one session, all four
    // reading before any of them wrote, giving sessions_in_phase = 3 for one workout. The read
    // below is the pre-write one every racer sees; the UPDATE's `isNull(completed_at)` guard is
    // what separates them, and returning false is how the database says "you were not first".
    getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt: new Date(), completedAt: null })
    completeWorkoutSession.mockResolvedValue(false)
    getWorkoutSessionProgramSessionId.mockResolvedValue('ps-1')

    const result = await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1' })

    expect(result).toEqual({ alreadyCompleted: true, programSessionId: 'ps-1' })
    expect(incrementSessionsInPhase).not.toHaveBeenCalled()
    expect(updatePrescriptionStatus).not.toHaveBeenCalled()
  })

  it('skips the phase-counter side effects for a session with no linked program session (AI-dynamic/freeform)', async () => {
    getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt: new Date(), completedAt: null })
    getWorkoutSessionProgramSessionId.mockResolvedValue(null)

    const result = await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1' })

    expect(result).toEqual({ alreadyCompleted: false, programSessionId: null })
    expect(updatePrescriptionStatus).not.toHaveBeenCalled()
    expect(incrementSessionsInPhase).not.toHaveBeenCalled()
  })

  it('throws for a session id not owned by the caller instead of silently no-op-ing', async () => {
    getWorkoutSessionById.mockResolvedValue(null)

    await expect(completeWorkoutFromPayload('attacker', { workoutSessionId: 'victim-ws' }))
      .rejects.toMatchObject({ name: 'NotFoundError' })
    expect(completeWorkoutSession).not.toHaveBeenCalled()
  })

  it('uses the client-provided completedAtMs instead of server-receipt time when present', async () => {
    // An offline replay: the session started an hour before the timestamp it reports finishing at.
    // (The fixture used to start the session *now* and finish it a year earlier, which the
    // Q-24 §7 startedAt comparison correctly refuses.)
    const completedAtMs = Date.now() - 24 * 60 * 60_000
    getWorkoutSessionById.mockResolvedValue({
      id: 'ws-1', startedAt: new Date(completedAtMs - 60 * 60_000), completedAt: null,
    })
    getWorkoutSessionProgramSessionId.mockResolvedValue('ps-1')

    await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1', completedAtMs })

    expect(completeWorkoutSession).toHaveBeenCalledWith('ws-1', 'u1', new Date(completedAtMs))
  })

  describe('how long the workout was paused (#3266)', () => {
    const startedAt = new Date(Date.now() - 2 * 60 * 60_000)
    const completedAtMs = startedAt.getTime() + 60 * 60_000

    it('stores the phone\'s paused seconds with the completion', async () => {
      getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt, completedAt: null })
      getWorkoutSessionProgramSessionId.mockResolvedValue(null)

      await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1', completedAtMs, pausedSec: 600 })

      expect(completeWorkoutSession).toHaveBeenCalledWith('ws-1', 'u1', new Date(completedAtMs), 600)
    })

    it('leaves it unset for a build that cannot pause, rather than writing a zero', async () => {
      getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt, completedAt: null })
      getWorkoutSessionProgramSessionId.mockResolvedValue(null)

      await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1', completedAtMs })

      expect(completeWorkoutSession.mock.calls[0]).toHaveLength(3)
    })

    it('cuts a pause longer than the session to the session, as a bad clock reading', async () => {
      getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt, completedAt: null })
      getWorkoutSessionProgramSessionId.mockResolvedValue(null)

      await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1', completedAtMs, pausedSec: 86_400 })

      expect(completeWorkoutSession).toHaveBeenCalledWith('ws-1', 'u1', new Date(completedAtMs), 3_600)
    })

    it('refuses a negative, fractional or day-plus pause at the payload', async () => {
      const { CompleteWorkoutPayloadSchema } = await import('../complete-payload')
      const id = '3f9d6c2e-7b1a-4c58-9a4e-2d5b8f1c0a77'
      expect(CompleteWorkoutPayloadSchema.safeParse({ workoutSessionId: id, pausedSec: 0 }).success).toBe(true)
      for (const pausedSec of [-1, 1.5, 86_401, Number.NaN]) {
        expect(CompleteWorkoutPayloadSchema.safeParse({ workoutSessionId: id, pausedSec }).success).toBe(false)
      }
    })
  })

  it('falls back to server-receipt time when completedAtMs is absent (legacy client)', async () => {
    getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt: new Date(), completedAt: null })
    getWorkoutSessionProgramSessionId.mockResolvedValue('ps-1')

    const before = Date.now()
    await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1' })
    const stampedDate = completeWorkoutSession.mock.calls[0][2] as Date

    expect(stampedDate.getTime()).toBeGreaterThanOrEqual(before)
  })

  describe('AI-1: setLastSessionRanPrescription (revives the rep-completion signal chain)', () => {
    it.each(['accepted', 'auto_applied'] as const)(
      'records ranPrescription=true when prescriptionStatus is %s',
      async (prescriptionStatus) => {
        getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt: new Date(), completedAt: null })
        getWorkoutSessionProgramSessionId.mockResolvedValue('ps-1')
        getSessionPeriodization.mockResolvedValue({ prescriptionStatus, prescription: { id: 'presc-1' } })

        await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1' })

        expect(setLastSessionRanPrescription).toHaveBeenCalledWith('u1', 'ps-1', true, expect.any(Date))
      },
    )

    it('records ranPrescription=true when prescriptionStatus is pending with a stored prescription', async () => {
      getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt: new Date(), completedAt: null })
      getWorkoutSessionProgramSessionId.mockResolvedValue('ps-1')
      getSessionPeriodization.mockResolvedValue({ prescriptionStatus: 'pending', prescription: { id: 'presc-1' } })

      await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1' })

      expect(setLastSessionRanPrescription).toHaveBeenCalledWith('u1', 'ps-1', true, expect.any(Date))
    })

    it('records ranPrescription=false when pending but no prescription is stored', async () => {
      getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt: new Date(), completedAt: null })
      getWorkoutSessionProgramSessionId.mockResolvedValue('ps-1')
      getSessionPeriodization.mockResolvedValue({ prescriptionStatus: 'pending', prescription: null })

      await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1' })

      expect(setLastSessionRanPrescription).toHaveBeenCalledWith('u1', 'ps-1', false, expect.any(Date))
    })

    it.each(['none', 'dismissed', 'consumed'] as const)(
      'records ranPrescription=false when prescriptionStatus is %s',
      async (prescriptionStatus) => {
        getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt: new Date(), completedAt: null })
        getWorkoutSessionProgramSessionId.mockResolvedValue('ps-1')
        getSessionPeriodization.mockResolvedValue({ prescriptionStatus, prescription: null })

        await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1' })

        expect(setLastSessionRanPrescription).toHaveBeenCalledWith('u1', 'ps-1', false, expect.any(Date))
      },
    )

    it('records ranPrescription=false when there is no periodization state at all (non-AI-dynamic program)', async () => {
      getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt: new Date(), completedAt: null })
      getWorkoutSessionProgramSessionId.mockResolvedValue('ps-1')
      getSessionPeriodization.mockResolvedValue(null)

      await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1' })

      expect(setLastSessionRanPrescription).toHaveBeenCalledWith('u1', 'ps-1', false, expect.any(Date))
    })

    it('does not record on a replayed (already-completed) session', async () => {
      getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt: new Date(), completedAt: new Date() })
      completeWorkoutSession.mockResolvedValue(false)
      getWorkoutSessionProgramSessionId.mockResolvedValue('ps-1')

      await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1' })

      expect(setLastSessionRanPrescription).not.toHaveBeenCalled()
    })
  })
})

// Q-24 §7: `completedAtMs` was accepted unbounded and never compared to the session's own start.
describe('resolveCompletedAt', () => {
  const now = new Date('2026-07-29T10:00:00Z')
  const startedAt = new Date('2026-07-29T09:00:00Z')

  it('keeps a client timestamp that sits after the start and is not in the future', () => {
    const t = new Date('2026-07-29T09:52:00Z')
    expect(resolveCompletedAt(t.getTime(), startedAt, now)).toEqual(t)
  })

  it('keeps an offline replay from days ago — nothing about it is unusable', () => {
    const oldStart = new Date('2026-07-20T09:00:00Z')
    const t = new Date('2026-07-20T10:05:00Z')
    expect(resolveCompletedAt(t.getTime(), oldStart, now)).toEqual(t)
  })

  it('falls back to server time when the client says it finished before it started', () => {
    expect(resolveCompletedAt(startedAt.getTime() - 1, startedAt, now)).toEqual(now)
  })

  it('falls back to server time for a clock far in the future', () => {
    expect(resolveCompletedAt(now.getTime() + 4 * 60 * 60_000, startedAt, now)).toEqual(now)
  })

  it('tolerates an hour of ordinary clock skew rather than discarding it', () => {
    const skewed = now.getTime() + 30 * 60_000
    expect(resolveCompletedAt(skewed, startedAt, now)).toEqual(new Date(skewed))
  })

  it('falls back to server time for a non-finite or out-of-Date-range value', () => {
    // 1e20 ms is outside the Date range; `new Date(1e20)` is Invalid and 500s the driver.
    expect(resolveCompletedAt(Infinity, startedAt, now)).toEqual(now)
    expect(resolveCompletedAt(1e20, startedAt, now)).toEqual(now)
    expect(resolveCompletedAt(-1, startedAt, now)).toEqual(now)
  })

  it('falls back to server time when absent, as before', () => {
    expect(resolveCompletedAt(undefined, startedAt, now)).toEqual(now)
  })
})

// #4097: the finish names the plan the workout was trained on.
describe('CompleteWorkoutPayloadSchema planGeneratedAt and planPhase (#4097)', () => {
  const base = { workoutSessionId: '00000000-0000-4000-8000-000000000001', completedAtMs: 1_795_000_000_000 }
  const parse = async (extra: Record<string, unknown>) => {
    const { CompleteWorkoutPayloadSchema } = await import('../complete-payload')
    return CompleteWorkoutPayloadSchema.safeParse({ ...base, ...extra })
  }
  it('accepts the identity, an explicit null (trained no plan), and an older build that sends none', async () => {
    const { CompleteWorkoutPayloadSchema } = await import('../complete-payload')
    expect(CompleteWorkoutPayloadSchema.parse({ ...base, planGeneratedAt: '2026-10-20T05:00:00.123Z' }).planGeneratedAt).toBe('2026-10-20T05:00:00.123Z')
    expect(CompleteWorkoutPayloadSchema.parse({ ...base, planGeneratedAt: null }).planGeneratedAt).toBeNull()
    expect('planGeneratedAt' in CompleteWorkoutPayloadSchema.parse(base)).toBe(false)
    expect('planPhase' in CompleteWorkoutPayloadSchema.parse(base)).toBe(false)
  })
  it('drops anything that is not a believable timestamp rather than refusing the completion', async () => {
    const future = new Date(Date.now() + 3 * 3_600_000).toISOString()
    for (const bad of ['yesterday', 17, '2026-10-20T05:00:00Z'.repeat(4), '2001-01-01T00:00:00.000Z', future]) {
      const parsed = await parse({ planGeneratedAt: bad })
      expect(parsed.success).toBe(true)
      expect(parsed.success && parsed.data.planGeneratedAt).toBeUndefined()
    }
  })
  it('allows a little clock skew ahead, and reads the phase', async () => {
    const soon = new Date(Date.now() + 2 * 60_000).toISOString()
    const parsed = await parse({ planGeneratedAt: soon, planPhase: 'deload' })
    expect(parsed.success && parsed.data).toMatchObject({ planGeneratedAt: soon, planPhase: 'deload' })
    const unknown = await parse({ planPhase: 'warp' })
    expect(unknown.success && unknown.data.planPhase).toBeUndefined()
  })
})

// #4119: the plan phase the phone names is stored in the statement that stamps the completion, and the
// increment reads the workout as stored (it is given the workout's id, not a value to trust).
describe('the finish stores the plan phase (#4119)', () => {
  const completedAtMs = 1_795_000_000_000
  beforeEach(() => {
    getWorkoutSessionById.mockResolvedValue({ id: 'ws-1', startedAt: new Date(completedAtMs - 3_600_000), completedAt: null })
    getWorkoutSessionProgramSessionId.mockResolvedValue('ps-1')
  })
  it('passes planPhase to the stamping call', async () => {
    await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1', completedAtMs, planPhase: 'accumulation' })
    expect(completeWorkoutSession).toHaveBeenCalledWith('ws-1', 'u1', new Date(completedAtMs), undefined, 'accumulation')
  })
  it('keeps the pause and the plan phase together', async () => {
    await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1', completedAtMs, pausedSec: 600, planPhase: 'deload' })
    expect(completeWorkoutSession).toHaveBeenCalledWith('ws-1', 'u1', new Date(completedAtMs), 600, 'deload')
  })
  it('an older payload says nothing: the call is the three-argument one it always was', async () => {
    await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1', completedAtMs })
    expect(completeWorkoutSession.mock.calls[0]).toHaveLength(3)
  })
  it('the increment is given the workout id and no value of its own: a plan phase is read from the stored row', async () => {
    await completeWorkoutFromPayload('u1', { workoutSessionId: 'ws-1', completedAtMs, planPhase: 'deload', planGeneratedAt: '2026-11-01T00:00:00.000Z' })
    expect(incrementSessionsInPhase).toHaveBeenCalledWith('u1', 'ps-1', 'ws-1')
  })
})
