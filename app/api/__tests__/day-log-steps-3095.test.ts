// #3095: the day screen showed the ring's step count alone, so on a treadmill day it disagreed with
// Home, which adds the session's steps. It now builds the figure with the same shared builder.
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest'

const TZ = 'Australia/Brisbane'

const repo = vi.hoisted(() => ({
  steps: null as number | null,
  activityLogs: [] as Record<string, unknown>[],
}))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u1', timezone: TZ } })) }))
// Today's Activity score is scored live on this route (#2435); this repo cannot, and that is not what
// this file is about, so the report of the failed score goes nowhere.
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    getDayLog: async () => [],
    // The day's row, within whatever window is asked for (#3793: today's is read from a wider window).
    listBodyMetrics: async (_u: string, from: string, to: string) =>
      [{ date: todayInTz(TZ), steps: repo.steps, weightKg: 80 }].filter(m => m.date >= from && m.date <= to),
    getBodyFatCalibration: async () => null,
    listSleepSessions: async () => [],
    getDerivedScoresForDay: async () => null,
    getHrForWindow: async () => [],
    listActivityLogs: async () => repo.activityLogs,
    getOuraDailySummary: async () => [],
    getOuraCloudSwitchDay: async () => null,
    getOuraDaily: async () => [],   // #4338: read with the first batch, used only from the switch day
  }),
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/day-log/route'
import { todayInTz, dateStrMidnightInTz } from '@trainingai/shared/date-utils'

const day = todayInTz(TZ)
// #4534: the code under test works out "today" itself. Hold the clock at local midday of the seeded day
// (only `Date` is faked), so a run that crosses local midnight reads the day it seeded (as #4526 did).
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(dateStrMidnightInTz(day, TZ).getTime() + 12 * 3_600_000) }) })
afterAll(() => { vi.useRealTimers() })
// Sessions start at local midday so the day cannot flip on a timezone edge.
const activity = (activityType: string, steps: number) => ({
  id: activityType, userId: 'u1', date: day, activityType, title: activityType,
  startTime: '12:00:00', endTime: '12:40:00', durationMin: 40, distanceKm: 3, steps, createdAt: new Date(),
})

async function steps() {
  const res = await GET(new NextRequest(`http://localhost/api/day-log?date=${day}`))
  expect(res.status).toBe(200)
  return ((await res.json()) as { bodyMeta: { steps: number | null } | null }).bodyMeta?.steps
}

describe('day screen step count (#3095)', () => {
  beforeEach(() => { repo.steps = 9_000; repo.activityLogs = [] })

  it('adds a treadmill session\'s steps', async () => {
    repo.activityLogs = [activity('treadmill', 3_500)]
    expect(await steps()).toBe(12_500)
  })

  it('does not add a GPS walk the ring already counted', async () => {
    repo.activityLogs = [activity('walk', 4_100)]
    expect(await steps()).toBe(9_000)
  })

  it('keeps a missing device count missing when there is nothing indoor', async () => {
    repo.steps = null
    expect(await steps()).toBeNull()
  })
})
