// #4548 — today's live Activity load names each read it answered with an empty value, and a finished
// day refuses to score on a lost switch-day lookup like it does on its other lost reads. Fake repository,
// made-up empty account, the clock held at one fixed local day; no database, no model call.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../hr-profile', async importActual => {
  const actual = await importActual<typeof import('../hr-profile')>()
  return { ...actual, resolveHrProfile: vi.fn(actual.resolveHrProfile) }
})

import { loadActivityDay } from '../activity-day-load'
import { resolveHrProfile } from '../hr-profile'

const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-18'
const YESTERDAY = '2026-11-17'

function fakeRepo(over: Record<string, unknown> = {}) {
  return {
    listBodyMetrics: vi.fn(async () => []),
    listSleepSessions: vi.fn(async (..._a: unknown[]) => []),
    getWorkoutSessionsFrom: vi.fn(async () => []),
    getHrForWindow: vi.fn(async () => []),
    getActiveProgram: vi.fn(async () => null),
    getUserById: vi.fn(async () => ({ timezone: TZ, dateOfBirth: '1990-01-01' })),
    getUserGoals: vi.fn(async () => null),
    getPerMinuteMovementSeries: vi.fn(async () => []),
    listActivityLogs: vi.fn(async () => []),
    getObservedHrProfile: vi.fn(async () => ({ min: null, max: null, avg: null, sampleCount: 0, isReliable: false, outOfBandRejected: 0, highestPlausible: null })),
    listFitnessTests: vi.fn(async () => []),
    ...over,
  } as never
}
const boom = () => Promise.reject(new Error('connection terminated unexpectedly'))

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T12:00:00+10:00`) }) })
afterEach(() => { vi.useRealTimers() })

describe("today's live activity load names what it lost (#4548)", () => {
  const lostOn = async (over: Record<string, unknown>) => {
    const lost: string[] = []
    const day = await loadActivityDay(fakeRepo(over), 'u1', TZ, TODAY, { onDegraded: n => lost.push(n) })
    expect(day).toBeTruthy()
    return lost
  }

  it('healthy: nothing named', async () => { expect(await lostOn({})).toEqual([]) })
  it('goals', async () => { expect(await lostOn({ getUserGoals: boom })).toEqual(['goals']) })
  it('movement', async () => { expect(await lostOn({ getPerMinuteMovementSeries: boom })).toEqual(['movement']) })
  it('treadmill steps', async () => { expect(await lostOn({ listActivityLogs: boom })).toEqual(['treadmill steps']) })
  it('sleep', async () => { expect(await lostOn({ listSleepSessions: boom })).toEqual(['sleep']) })
  it('heart rate profile', async () => {
    vi.mocked(resolveHrProfile).mockRejectedValueOnce(new Error('connection terminated unexpectedly'))
    expect(await lostOn({})).toEqual(['heart rate profile'])
  })
  it('a lost switch-day lookup behind the sleep read', async () => {
    const listSleepSessions = vi.fn(async (...a: unknown[]) => { (a[3] as { onSwitchDayUnread?: () => void })?.onSwitchDayUnread?.(); return [] })
    expect(await lostOn({ listSleepSessions })).toEqual(['switch day'])
  })
})

describe('a finished day refuses to score on a lost switch-day lookup (#4548)', () => {
  const lostLookup = vi.fn(async (...a: unknown[]) => { (a[3] as { onSwitchDayUnread?: () => void })?.onSwitchDayUnread?.(); return [] })

  it('throws, and names nothing', async () => {
    const lost: string[] = []
    await expect(loadActivityDay(fakeRepo({ listSleepSessions: lostLookup }), 'u1', TZ, YESTERDAY, { onDegraded: n => lost.push(n) })).rejects.toThrow(/switch-day lookup/)
    expect(lost).toEqual([])
  })

  it('healthy: scores', async () => {
    expect(await loadActivityDay(fakeRepo(), 'u1', TZ, YESTERDAY)).toBeTruthy()
  })
})
