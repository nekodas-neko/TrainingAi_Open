// #4445. `foodLoggingCoverage` falls back to the check-in dates when its read fails. A caller that
// must not show a budget built on that lesser answer is told through the callback.
import { describe, it, expect, vi } from 'vitest'
import { foodLoggingCoverage } from '../logging-completeness'

describe('foodLoggingCoverage reports a failed read', () => {
  it('calls back once and answers the check-in dates alone', async () => {
    const onReadFailure = vi.fn()
    const repo = { listMealLoggingCompleteness: async () => { throw new Error('connection reset') } }
    const out = await foodLoggingCoverage(repo as never, 'u1', '2026-12-01', '2026-12-07', ['2026-12-03'], onReadFailure)
    expect(onReadFailure).toHaveBeenCalledTimes(1)
    expect([...out.complete]).toEqual(['2026-12-03'])
    expect(out.zeroIntake.size).toBe(0)
  })

  it('does not call back when the read answers, and needs no callback to fail quietly as before', async () => {
    const onReadFailure = vi.fn()
    const ok = { listMealLoggingCompleteness: async () => [{ date: '2026-12-02', complete: true, explicit: true, zeroIntake: false }] }
    await foodLoggingCoverage(ok as never, 'u1', '2026-12-01', '2026-12-07', [], onReadFailure)
    expect(onReadFailure).not.toHaveBeenCalled()
    const bad = { listMealLoggingCompleteness: async () => { throw new Error('connection reset') } }
    await expect(foodLoggingCoverage(bad as never, 'u1', '2026-12-01', '2026-12-07', [])).resolves.toBeTruthy()
  })
})
