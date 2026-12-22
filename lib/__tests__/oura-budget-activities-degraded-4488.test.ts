// #4488: a read these helpers swallow tells the caller, so a caller that keeps its result can refuse to
// keep a lesser one. Pure: fake repositories, no database.
import { describe, it, expect, vi } from 'vitest'
import { budgetMovement, ouraBudgetActivities, readEveningBefore } from '@/lib/health/oura-budget-activities'

const none = { activityLogs: [], sessions: [] }
const row = { day: '2026-12-08', activityType: 'running', start: new Date('2026-12-08T05:00:00Z'), end: new Date('2026-12-08T05:40:00Z'), distanceKm: 5, calories: 300, dismissed: false, source: 'oura' }

describe('swallowed reads report themselves', () => {
  it('the evening-before read', async () => {
    const onDegraded = vi.fn()
    const repo = { listActivityLogs: vi.fn().mockRejectedValue(new Error('down')) }
    expect(await readEveningBefore(repo, 'u', '2026-12-08', onDegraded)).toEqual([])
    expect(onDegraded).toHaveBeenCalledTimes(1)
  })

  it('the source-session read, and the evening-before read behind it', async () => {
    const a = vi.fn()
    const down = { getSourceActivitySessions: vi.fn().mockRejectedValue(new Error('down')), listActivityLogs: vi.fn().mockResolvedValue([]) }
    expect(await ouraBudgetActivities(down, 'u', '2026-12-08', '2026-12-09', 'UTC', none, undefined, a)).toEqual([])
    expect(a).toHaveBeenCalledTimes(1)
    const b = vi.fn()
    const half = { getSourceActivitySessions: vi.fn().mockResolvedValue([row]), listActivityLogs: vi.fn().mockRejectedValue(new Error('down')) }
    await ouraBudgetActivities(half as never, 'u', '2026-12-08', '2026-12-09', 'UTC', none, undefined, b)
    expect(b).toHaveBeenCalledTimes(1)
  })

  it('budgetMovement passes it down, and stays quiet when nothing failed', async () => {
    const quiet = vi.fn()
    const ok = { getSourceActivitySessions: vi.fn().mockResolvedValue([]), listActivityLogs: vi.fn().mockResolvedValue([]) }
    await budgetMovement(ok, 'u', '2026-12-08', '2026-12-09', 'UTC', none, quiet)
    expect(quiet).not.toHaveBeenCalled()
    const loud = vi.fn()
    const down = { getSourceActivitySessions: vi.fn().mockRejectedValue(new Error('down')), listActivityLogs: vi.fn().mockResolvedValue([]) }
    await budgetMovement(down, 'u', '2026-12-08', '2026-12-09', 'UTC', none, loud)
    expect(loud).toHaveBeenCalledTimes(1)
  })
})
