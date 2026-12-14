// #4256: three more windows counted back in 24-hour steps (exercise HR trend, sleep/performance
// correlation, sleep sessions), plus the correlation's "night before" lookup, which stepped an
// instant back 24 h instead of a local day. Clocks sit at local midday just after the clocks went
// forward, so the old arithmetic lands an hour into the wrong day; Brisbane has no change.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = vi.hoisted(() => ({
  tz: 'Australia/Brisbane',
  calls: [] as { name: string; args: unknown[] }[],
  workouts: [] as unknown[],
  sleep: [] as unknown[],
}))

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4256', timezone: state.tz } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => {
  const repo = new Proxy({}, {
    get: (_t, name: string) => name === 'then' ? undefined : async (...args: unknown[]) => {
      state.calls.push({ name, args })
      if (name === 'getWorkoutSessionsFrom') return state.workouts
      if (name === 'getSleepCoverageEnd') return null
      if (name === 'listSleepSessions') return state.sleep
      return []
    },
  })
  return { getRepository: async () => repo, getRepositoryAsync: async () => repo }
})
vi.mock('@trainingai/shared/health/sleep-night', async (orig) => ({
  ...(await orig<typeof import('@trainingai/shared/health/sleep-night')>()),
  nightSessions: (rows: unknown[]) => rows,
  canonicalNightsByDate: (rows: unknown[]) => rows,
  recordsSleep: () => true,
}))
vi.mock('@trainingai/shared/health/correlation', async (orig) => ({
  ...(await orig<typeof import('@trainingai/shared/health/correlation')>()),
  buildExercise1rmBaseline: () => ({}),
  sessionMean1RmPct: () => 5,
}))
vi.mock('@trainingai/shared/health/partial-night', () => ({ isPartialNight: () => false }))
vi.mock('@trainingai/shared/workout/exercise-hr-trend', () => ({ aggregateExerciseHrTrend: () => ({}) }))

import { GET as exerciseHrTrend } from '@/app/api/workout/exercise-hr-trend/route'
import { GET as sleepCorrelation } from '@/app/api/sleep-performance-correlation/route'
import { GET as sleepSessions } from '@/app/api/sleep-sessions/route'

const CASES = [
  // tz, local midday just after the change, 30-day start, 90-day start, 180-day start (as dates)
  { tz: 'America/New_York', now: '2026-03-09T12:00:00-04:00', d30: '2026-02-07', d90: '2025-12-09', d180: '2025-09-10' },
  { tz: 'Australia/Sydney', now: '2026-10-05T12:00:00+11:00', d30: '2026-09-05', d90: '2026-07-07', d180: '2026-04-08' },
  { tz: 'Australia/Brisbane', now: '2026-03-09T12:00:00+10:00', d30: '2026-02-07', d90: '2025-12-09', d180: '2025-09-10' },
]
const localDate = (d: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d)
const localClock = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
const first = (name: string) => state.calls.find(c => c.name === name)!.args

describe.each(CASES)('local-day windows — $tz', ({ tz, now, d30, d90, d180 }) => {
  beforeEach(() => {
    state.tz = tz
    state.calls = []
    state.workouts = []
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
  })
  afterEach(() => vi.useRealTimers())

  it('exercise-hr-trend `since` is local midnight, N local days back', async () => {
    await exerciseHrTrend(new NextRequest('http://localhost/api/workout/exercise-hr-trend?exerciseName=Squat&days=180'))
    const since = (first('getSetHrStatsForExercise')[1] as { since: Date }).since
    expect(localDate(since, tz)).toBe(d180)
    expect(localClock(since, tz)).toBe('00:00')
  })

  it('sleep-performance-correlation reads 90 local days of sleep and workouts', async () => {
    await sleepCorrelation()
    expect(first('listSleepSessions')[1]).toBe(d90)
    const from = first('getWorkoutSessionsFrom')[1] as Date
    expect(localDate(from, tz)).toBe(d90)
    expect(localClock(from, tz)).toBe('00:00')
  })

  it('sleep-sessions reads the last 30 local days', async () => {
    await sleepSessions(new Request('http://localhost/api/sleep-sessions'))
    expect(first('listSleepSessions')[1]).toBe(d30)
  })
})

describe('sleep-performance-correlation pairs a workout with the previous local day', () => {
  beforeEach(() => {
    state.tz = 'America/New_York'
    state.calls = []
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-03-09T12:00:00-04:00'))
  })
  afterEach(() => {
    vi.useRealTimers()
    state.sleep = []
    state.workouts = []
  })

  it('a 00:30 workout the day after the clocks went forward pairs with the night keyed to the day before', async () => {
    // 00:30 EDT on 9 Mar is 23:30 EST on the 7th when stepped back 24 h, so the old lookup asked for
    // the night of the 7th and missed the night of the 8th, which is the one it should pair with.
    state.workouts = [{ startedAt: new Date('2026-03-09T00:30:00-04:00'), exercises: [{ name: 'Bench Press' }] }]
    state.sleep = [{ date: '2026-03-08', durationHours: 7.5 }]
    const body = await (await sleepCorrelation()).json() as { buckets: { count: number }[] }
    expect(body.buckets.reduce((a, b) => a + b.count, 0)).toBe(1)
  })
})
