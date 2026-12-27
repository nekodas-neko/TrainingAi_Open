// #4256: windows that start "N days back" were built as `local midnight − N × 86 400 000`, which is
// an hour out for the whole stretch after a daylight-saving change in the window and lands on the
// previous local day (23:00 the evening before). Each route below must start its window on the
// calendar date N local days back. The clock is pinned to local midday just after a change, so the
// fixture fails on the old arithmetic: New York after 8 Mar 2026 (clocks forward) and Sydney after
// 4 Oct 2026 (clocks forward). Brisbane has no change and must not move.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const state = vi.hoisted(() => ({ tz: 'Australia/Brisbane', calls: [] as { name: string; args: unknown[] }[] }))

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4256', timezone: state.tz } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => {
  const repo = new Proxy({}, {
    get: (_t, name: string) => name === 'then' ? undefined : async (...args: unknown[]) => {
      state.calls.push({ name, args })
      return name === 'getUserById' ? { dateOfBirth: '1990-01-01' } : []
    },
  })
  return { getRepository: async () => repo, getRepositoryAsync: async () => repo }
})
vi.mock('@trainingai/shared/health/hr-profile', async (orig) => ({
  ...(await orig<typeof import('@trainingai/shared/health/hr-profile')>()),
  resolveHrProfile: async () => ({ zones: [], source: null, observed: {} }),
  hasHrSource: () => false,
}))

import { dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { GET as zoneMinutes } from '@/app/api/zone-minutes/route'
import { GET as cardioTrends } from '@/app/api/cardio-trends/route'
import { GET as cardioWeek } from '@/app/api/cardio-week/route'
import { GET as activityLogs } from '@/app/api/activity-logs/route'
import { GET as fitnessTests } from '@/app/api/fitness-tests/route'
import { GET as segmentStats } from '@/app/api/guided-walk/segment-stats/route'
import { GET as runningBests } from '@/app/api/running-bests/route'
import { GET as runTypeStats } from '@/app/api/running-plan/run-type-stats/route'

// Local midday, a few days after the clocks went forward.
const CLOCKS = {
  'America/New_York': '2026-03-09T12:00:00-04:00',
  'Australia/Sydney': '2026-10-05T12:00:00+11:00',
  'Australia/Brisbane': '2026-03-09T12:00:00+10:00',
} as const
// Expected start dates, counted on the calendar from 2026-03-09 (New York, Brisbane) and 2026-10-05 (Sydney).
const FROM: Record<string, Record<string, string>> = {
  'America/New_York': { z: '2026-02-08', trendsZone: '2026-01-12', trendsRun: '2025-12-09', activity14: '2026-02-24', long: '2023-03-10', obs30: '2026-02-07', obs60: '2026-01-08' },
  'Australia/Sydney': { z: '2026-09-06', trendsZone: '2026-08-10', trendsRun: '2026-07-07', activity14: '2026-09-22', long: '2023-10-06', obs30: '2026-09-05', obs60: '2026-08-06' },
  'Australia/Brisbane': { z: '2026-02-08', trendsZone: '2026-01-12', trendsRun: '2025-12-09', activity14: '2026-02-24', long: '2023-03-10', obs30: '2026-02-07', obs60: '2026-01-08' },
}
const req = (url: string) => new NextRequest(`http://localhost${url}`)
const firstCall = (name: string) => state.calls.find(c => c.name === name)!.args

describe.each(Object.keys(CLOCKS))('windows count back in local days — %s', (tz) => {
  const exp = FROM[tz]
  beforeEach(() => {
    state.tz = tz
    state.calls = []
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(CLOCKS[tz as keyof typeof CLOCKS]))
  })
  afterEach(() => vi.useRealTimers())

  it('zone-minutes default window is the last 30 local days', async () => {
    const res = await zoneMinutes(req('/api/zone-minutes'))
    expect((await res.json()).from).toBe(exp.z)
  })
  it('cardio-trends starts the zone and run windows on whole local days', async () => {
    await cardioTrends()
    expect(firstCall('getZoneMinutesRange')[1]).toBe(exp.trendsZone)
    expect(firstCall('listActivityLogs')[1]).toBe(exp.trendsRun)
  })
  it('fitness-tests `days` is that many local days including today', async () => {
    await fitnessTests(req('/api/fitness-tests?days=30'))
    expect(firstCall('listFitnessTests')[1]).toBe(exp.z)
  })
  it('activity-logs `days` is that many local days including today', async () => {
    await activityLogs(req('/api/activity-logs?days=14'))
    expect(firstCall('listActivityLogs')[1]).toBe(exp.activity14)
  })
  it.each([
    ['guided-walk segment-stats', segmentStats],
    ['running-bests', runningBests],
    ['run-type-stats', runTypeStats],
  ])('%s looks back 1095 local days', async (_n, handler) => {
    await handler()
    expect(firstCall('listActivityLogs')[1]).toBe(exp.long)
  })
  it('cardio-week windows start at local midnight, 30 and 60 local days back', async () => {
    await cardioWeek()
    const [, observedFrom] = firstCall('getObservedHrProfile') as [string, Date]
    const prior = state.calls.filter(c => c.name === 'getObservedHrProfile')[1].args as [string, Date, Date]
    const localMidnight = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)
    expect(localMidnight(observedFrom)).toBe('00:00')
    expect(localMidnight(prior[1])).toBe('00:00')
    expect(prior[2].getTime()).toBe(observedFrom.getTime())
    // Exact instants: a 29- or 31-day window would land on another date and fail.
    expect(observedFrom.getTime()).toBe(dateStrMidnightInTz(exp.obs30, tz).getTime())
    expect(prior[1].getTime()).toBe(dateStrMidnightInTz(exp.obs60, tz).getTime())
  })
})
