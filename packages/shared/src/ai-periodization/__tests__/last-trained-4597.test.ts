import { describe, it, expect } from 'vitest'
import { lastTrainedDay, completedDay } from '../last-trained'

describe('lastTrainedDay (#4597)', () => {
  const TZ = 'Australia/Brisbane'
  it('is the local day of the newest completed workout', () => {
    expect(lastTrainedDay([{ completedAt: new Date('2026-12-09T14:30:00Z') }], TZ)).toBe('2026/12/10')
  })
  it('skips a workout that was started but not completed', () => {
    const recent = [{ completedAt: null }, { completedAt: new Date('2026-12-04T02:00:00Z') }]
    expect(lastTrainedDay(recent, TZ)).toBe('2026/12/04')
  })
  it('is null for a session never completed', () => {
    expect(lastTrainedDay([], TZ)).toBeNull()
    expect(lastTrainedDay([{ completedAt: null }], TZ)).toBeNull()
  })
})

describe('completedDay (#4597)', () => {
  it('is the local day of the completion, whichever side of local midnight it falls', () => {
    expect(completedDay(new Date('2026-12-09T13:59:00Z'), 'Australia/Brisbane')).toBe('2026/12/09')
    expect(completedDay(new Date('2026-12-09T14:01:00Z'), 'Australia/Brisbane')).toBe('2026/12/10')
    expect(completedDay(new Date('2026-12-10T07:59:00Z'), 'America/Los_Angeles')).toBe('2026/12/09')
    expect(completedDay(new Date('2026-12-10T08:01:00Z'), 'America/Los_Angeles')).toBe('2026/12/10')
  })
  it('is null with no completion', () => {
    expect(completedDay(undefined, 'Australia/Brisbane')).toBeNull()
    expect(completedDay(null, 'Australia/Brisbane')).toBeNull()
  })
})
