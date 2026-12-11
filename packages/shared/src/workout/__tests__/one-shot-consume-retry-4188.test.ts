// #4188 item 4: the one-off's clear can give up behind a long lift-lock holder. It is tried once more
// after the log answers, so the lighter step is not served twice for want of one busy moment.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const consumeLiftOneShot = vi.fn(async (_u: string, _e: string, _at: Date) => {})

vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    getActiveProgramWithPhases: async () => null,
    getActiveProgram: async () => null,
    getExerciseType: async () => 'barbell',
    getDayLog: async () => [],
    createWorkoutSession: async () => ({ id: 'ws-1' }),
    ensureWorkoutSession: vi.fn(),
    setWorkoutSessionWarmupEnd: async () => {},
    logExerciseAndSets: async () => ({ exerciseLog: { id: 'el-1' }, inserted: true }),
    upsertPersonalRecordIfBetter: async () => false,
    countAllSessionsSinceStart: async () => new Map(),
    getSessionPeriodization: async () => null,
    listBodyMetrics: async () => [],
    getPrescriptionBasisBefore: async () => null,
    programSessionIdOwned: async () => true,
    getProgramSessionContext: async () => ({ phaseMode: 'ai_dynamic' as const, workoutSessionExists: false }),
    consumeLiftOneShot,
  }),
}))

import { logExerciseFromPayload } from '../log-exercise'

const TZ = 'Australia/Brisbane'
const body = {
  sessionName: 'Push', exercise: 'Bench Press', weights: [60, 60], sets: 2, reps: [8, 8],
  liftOneShotSetAt: '2026-11-20T01:00:00.000Z',
}
const settle = () => vi.advanceTimersByTimeAsync(2000)

beforeEach(() => { vi.useFakeTimers(); consumeLiftOneShot.mockReset(); vi.spyOn(console, 'error').mockImplementation(() => {}) })

describe('a one-off the log used up (#4188 item 4)', () => {
  it('the second try runs after the log has answered, not inside the failed first one', async () => {
    const order: string[] = []
    consumeLiftOneShot.mockImplementation(async () => {
      order.push(`consume${consumeLiftOneShot.mock.calls.length}`)
      if (consumeLiftOneShot.mock.calls.length === 1) throw new Error('55P03')
    })
    await logExerciseFromPayload('u1', body, TZ)
    order.push('answered')
    expect(consumeLiftOneShot).toHaveBeenCalledTimes(1)
    await settle()
    expect(order).toEqual(['consume1', 'answered', 'consume2'])
  })
  it('a clear that gave up is tried once more after the log answers', async () => {
    consumeLiftOneShot.mockRejectedValueOnce(new Error('55P03')).mockResolvedValue(undefined)
    await logExerciseFromPayload('u1', body, TZ)
    await settle()
    expect(consumeLiftOneShot).toHaveBeenCalledTimes(2)
  })
  it('a clear that worked is not repeated', async () => {
    consumeLiftOneShot.mockResolvedValue(undefined)
    await logExerciseFromPayload('u1', body, TZ)
    await settle()
    expect(consumeLiftOneShot).toHaveBeenCalledTimes(1)
  })
  it('two failures end there: the log still answers, and nothing is tried a third time', async () => {
    consumeLiftOneShot.mockRejectedValue(new Error('55P03'))
    await expect(logExerciseFromPayload('u1', body, TZ)).resolves.toMatchObject({ exerciseLogId: 'el-1' })
    await settle()
    expect(consumeLiftOneShot).toHaveBeenCalledTimes(2)
  })
})
