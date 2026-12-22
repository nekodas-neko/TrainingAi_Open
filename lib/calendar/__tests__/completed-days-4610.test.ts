// #4610: the web calendar's not-yet-uploaded days follow the same rule as the server's `completedDays`.
import { describe, it, expect, vi } from 'vitest'

const store = vi.hoisted(() => ({
  getActivityLogs: async () => [],
  getWorkoutSessions: async () => [
    { id: 'a', sessionName: 'Finished', syncStatus: 'pending', startedAt: '2026-12-09T13:30:00Z', completedAt: '2026-12-09T14:20:00Z' },
    { id: 'b', sessionName: 'Abandoned', syncStatus: 'pending', startedAt: '2026-12-08T02:00:00Z', completedAt: null },
  ],
  getExerciseLogs: async () => [{ id: 'log' }],
}))
vi.mock('@/lib/local-store', () => ({ getLocalStore: () => store }))

import { mergeCalendarOverlay, readLocalCalendarOverlay } from '../local-overlay'

describe('the local calendar overlay (#4610)', () => {
  it('dots a finished workout on the day it finished, and not one still unfinished', async () => {
    const overlay = await readLocalCalendarOverlay('user', 2026, 12, 'Australia/Brisbane')
    expect(overlay.completedDays).toEqual({ '2026/12/10': ['Finished'] })
  })

  it('adds those days to a server payload that has `completedDays`, and never invents the field', async () => {
    const overlay = await readLocalCalendarOverlay('user', 2026, 12, 'Australia/Brisbane')
    const server = { trainedDays: {}, completedDays: { '2026/12/01': ['Earlier'] }, activityDays: {} }
    expect(mergeCalendarOverlay(server, overlay).completedDays).toEqual({ '2026/12/01': ['Earlier'], '2026/12/10': ['Finished'] })
    expect(mergeCalendarOverlay({ trainedDays: {}, activityDays: {} }, overlay).completedDays).toBeUndefined()
  })
})
