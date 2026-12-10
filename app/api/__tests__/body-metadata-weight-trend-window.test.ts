// #2480: the Weight Trend card's slope was fitted to body-metadata's 7 `recent` rows while its
// approved mockup says 30 days. The route now serves `weightTrend` — every weigh-in in the last 30
// local days — and `recent` stays the 7 rows the sparkline, composition cards and metric sheets read.
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest'

const TZ = 'Australia/Brisbane'

const repo = vi.hoisted(() => ({
  bodyMetrics: [] as { date: string; weightKg?: number; steps?: number }[],
  historyFails: false,
}))

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { id: 'u1', timezone: TZ } })),
}))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    // Date-descending and bounded by [from, to], as the real repository is.
    listBodyMetrics: async (_u: string, from: string, to: string) => {
      if (repo.historyFails && from < shiftDateStr(todayInTz(TZ), -30)) throw new Error('read failed')
      return repo.bodyMetrics
        .filter(m => m.date >= from && m.date <= to)
        .sort((a, b) => (a.date < b.date ? 1 : -1))
    },
    listFoodLogs:           async () => [],
    listActivityLogs:       async () => [],
    listFoodLogsSummary:    async () => [],
    getWorkoutSessionsFrom: async () => [],
    getBodyFatCalibration:  async () => null,
    getAvgBpmBySession:     async () => new Map(),
  }),
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/body-metadata/route'
import { todayInTz, shiftDateStr, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
import { computeWeightRateKgPerWeek, WEIGHT_TREND_WINDOW_DAYS } from '@trainingai/shared/health/long-term-goal-progress'

const today = todayInTz(TZ)
// #4534: the code under test works out "today" itself. Hold the clock at local midday of the seeded day
// (only `Date` is faked), so a run that crosses local midnight reads the day it seeded (as #4526 did).
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(dateStrMidnightInTz(today, TZ).getTime() + 12 * 3_600_000) }) })
afterAll(() => { vi.useRealTimers() })
const day = (back: number) => shiftDateStr(today, -back)

async function get() {
  const res = await GET(new NextRequest('http://localhost/api/body-metadata'))
  expect(res.status).toBe(200)
  return res.json() as Promise<{
    recent: { date: string }[]
    weightTrend: { date: string; weightKg: number }[] | null
  }>
}

describe('body-metadata weightTrend (#2480)', () => {
  beforeEach(() => {
    repo.historyFails = false
    // Weigh-ins on days 2, 9, 16, 23 and 29 back, then two outside the window; a weightless row
    // on day 1 (steps only) that must not become a point.
    repo.bodyMetrics = [
      { date: day(1), steps: 9000 },
      { date: day(2), weightKg: 79.2 },
      { date: day(9), weightKg: 79.8 },
      { date: day(16), weightKg: 80.4 },
      { date: day(23), weightKg: 81.0 },
      { date: day(29), weightKg: 81.6 },
      { date: day(30), weightKg: 99 },
      { date: day(60), weightKg: 99 },
    ]
  })

  it('carries every weigh-in from the last 30 local days, today included, and nothing older', async () => {
    expect(WEIGHT_TREND_WINDOW_DAYS).toBe(30)
    const body = await get()
    expect(body.weightTrend?.map(p => p.date).sort()).toEqual([day(29), day(23), day(16), day(9), day(2)])
    expect(body.weightTrend?.every(p => typeof p.weightKg === 'number')).toBe(true)
  })

  it('leaves `recent` on its 7 days, so the sparkline and the other cards do not move', async () => {
    const body = await get()
    expect(body.recent.map(r => r.date)).toEqual([day(1), day(2)])
  })

  it('gives the slope a figure the 7-day rows could not', async () => {
    const body = await get()
    // One weigh-in in the week: no slope. Five across the month: −0.6 kg/wk.
    expect(computeWeightRateKgPerWeek(body.recent as never)).toBeNull()
    expect(computeWeightRateKgPerWeek(body.weightTrend!)).toBe(-0.6)
  })

  it('sends null, not an empty month, when the history read fails', async () => {
    repo.historyFails = true
    const body = await get()
    expect(body.weightTrend).toBeNull()
  })
})

describe('native profile body overview', () => {
  it('returns older readings without widening the normal recent window or crossing the cutoff', async () => {
    repo.historyFails = false;
    repo.bodyMetrics = [{date:day(1),steps:100},{date:day(200),weightKg:81},{date:day(367),weightKg:82}];
    const res = await GET(new NextRequest('http://localhost/api/body-metadata?overview=1'));
    const body = await res.json();
    expect(body.measuredOverview.map((x: {date:string}) => x.date)).toEqual([day(1),day(200)]);
    expect(body.recent.map((x: {date:string}) => x.date)).toEqual([day(1)]);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });
  it('keeps unavailable history distinct from an empty history', async () => {
    repo.historyFails = true;
    const res = await GET(new NextRequest('http://localhost/api/body-metadata?overview=1'));
    expect((await res.json()).measuredOverview).toBeNull();
  });
});

describe('compact profile overview (#4481)', () => {
  const yearOfRows = () =>
    Array.from({ length: 367 }, (_, n) => ({ date: day(n), weightKg: 80 + (n % 5) / 10, steps: 5000 + n }))

  it('overview=latest sends the newest value per metric, not the year of rows, under 20 KB', async () => {
    repo.historyFails = false
    repo.bodyMetrics = yearOfRows()
    const res = await GET(new NextRequest('http://localhost/api/body-metadata?overview=latest'))
    const text = await res.text()
    const body = JSON.parse(text)
    expect(body.measuredOverview).toBeUndefined()
    // The window is the week `recent` covers; older than it, one value per metric.
    expect(body.measuredLatest.windowFrom).toBe(day(7))
    expect(body.measuredLatest.window).toHaveLength(8)
    expect(body.measuredLatest.older.weightKg).toEqual({ value: 80.3, date: day(8) })
    expect(body.measuredLatest.older.steps).toEqual({ value: 5008, date: day(8) })
    expect(Buffer.byteLength(text)).toBeLessThan(20_000)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    // The rest of the answer, which the phone screens read, is as `overview=1` has it.
    const full = await (await GET(new NextRequest('http://localhost/api/body-metadata?overview=1'))).json()
    const { measuredLatest: _l, ...rest } = body
    const { measuredOverview: _o, ...fullRest } = full
    expect(rest).toEqual(fullRest)
  })

  it('overview=1 keeps the year of rows for the web app and adds no compact field', async () => {
    repo.historyFails = false
    repo.bodyMetrics = yearOfRows()
    const body = await (await GET(new NextRequest('http://localhost/api/body-metadata?overview=1'))).json()
    expect(body.measuredOverview).toHaveLength(367)
    expect('measuredLatest' in body).toBe(false)
  })

  it('without the flag, or with an unknown one, neither overview field is sent', async () => {
    repo.bodyMetrics = yearOfRows()
    for (const q of ['', '?overview=2']) {
      const body = await (await GET(new NextRequest('http://localhost/api/body-metadata' + q))).json()
      expect('measuredLatest' in body).toBe(false)
      expect('measuredOverview' in body).toBe(false)
    }
  })

  it('sends null, not an empty answer, when the history read fails', async () => {
    repo.historyFails = true
    const body = await (await GET(new NextRequest('http://localhost/api/body-metadata?overview=latest'))).json()
    expect(body.measuredLatest).toBeNull()
  })
})
