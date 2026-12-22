/**
 * #4254: two sections of /api/health-trends.
 *
 * - `hrv-volume` builds its HRV baseline from the device in use (`rowsOfDeviceInUse`), not a flat
 *   mean of the last 28 days that pools the ring's nights and Oura's, whose HRVs sit at different levels.
 * - `recovery-vs-strength&metric=temp` reads the night's temperature in the generic shape (the ring's
 *   summary, else the cloud source's deviation), not `oura_daily` alone.
 *
 * Every number is made up.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'

const TZ = 'Australia/Brisbane'
const today = todayInTz(TZ)
const day = (back: number) => shiftDateStr(today, -back)

const getWorkoutSessionsFrom = vi.fn(async (..._a: unknown[]) => [] as unknown[])
const listBodyMetrics = vi.fn(async (..._a: unknown[]) => [] as unknown[])
const getOuraDaily = vi.fn(async (..._a: unknown[]) => [] as unknown[])
const getOuraDailySummary = vi.fn(async (..._a: unknown[]) => [] as unknown[])

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4254', timezone: TZ } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const repo = () => ({ getWorkoutSessionsFrom, listBodyMetrics, getOuraDaily, getOuraDailySummary })
vi.mock('@/lib/data', () => ({ getRepository: async () => repo(), getRepositoryAsync: async () => repo() }))

vi.mock('@trainingai/shared/health/correlation', async (orig) => ({
  ...(await orig<typeof import('@trainingai/shared/health/correlation')>()),
  buildExercise1rmBaseline: () => ({}),
  sessionMean1RmPct: () => 5,
}))

import { GET } from '@/app/api/health-trends/route'

const get = async (qs: string) =>
  (await (await GET(new Request(`http://localhost/api/health-trends?${qs}`))).json()) as {
    buckets: { label: string; avg: number; count: number }[]
  }
const bucketOf = (body: { buckets: { label: string; count: number }[] }, label: string) =>
  body.buckets.find(b => b.label === label)

/** One lift on the given day: its tonnage in kg, local midday. */
const lift = (date: string, kg: number) => ({
  startedAt: new Date(`${date}T02:00:00Z`), // 12:00 Brisbane
  exercises: [{ exerciseName: 'Bench', volume: kg, sets: [] }],
})

beforeEach(() => {
  for (const m of [getWorkoutSessionsFrom, listBodyMetrics, getOuraDaily, getOuraDailySummary]) {
    m.mockReset(); m.mockResolvedValue([])
  }
})

describe('hrv-volume baseline is the device in use (#4254)', () => {
  it("is not pulled down by the previous device's nights", async () => {
    // Ring nights ran ~40 ms; Oura nights run ~80 ms. A flat 28-day mean (~63) would read an Oura
    // night of 80 as +27% of baseline. Judged against Oura's own nights (80) it is 100%.
    const rows = [
      ...[27, 26, 25, 24, 23, 22, 21, 20, 19, 18].map(d => ({ date: day(d), hrvMs: 40, hrvSource: 'ring' })),
      ...[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(d => ({ date: day(d), hrvMs: 80, hrvSource: 'oura_cloud' })),
    ]
    listBodyMetrics.mockResolvedValue(rows)
    getWorkoutSessionsFrom.mockResolvedValue([lift(day(5), 5000)])
    const body = await get('view=hrv-volume')
    expect(bucketOf(body, '0–10%')?.count).toBe(1) // 80 / 80 = 100%
    expect(bucketOf(body, '10%+')?.count ?? 0).toBe(0)
  })
})

describe('hrv-volume points are the device in use too (#4275)', () => {
  it("does not score an earlier device's night against the new device's normal", async () => {
    // A ring night 40 days ago (40 ms) and an Oura night 3 days ago (80 ms), a lift on each. Only the
    // Oura night is on the device in use; the ring night would read 40 / 80 = 50% of baseline.
    const rows = [
      { date: day(40), hrvMs: 40, hrvSource: 'ring' },
      ...[10, 9, 8, 7, 6, 3].map(d => ({ date: day(d), hrvMs: 80, hrvSource: 'oura_cloud' })),
    ]
    listBodyMetrics.mockResolvedValue(rows)
    getWorkoutSessionsFrom.mockResolvedValue([lift(day(40), 5000), lift(day(3), 5000)])
    const body = await get('view=hrv-volume')
    const total = body.buckets.reduce((s, b) => s + b.count, 0)
    expect(total).toBe(1)
    expect(bucketOf(body, '0–10%')?.count).toBe(1)
  })
})

describe("recovery-vs-strength temperature reads the ring's nights as well as the cloud's (#4254)", () => {
  const run = async () => {
    getWorkoutSessionsFrom.mockResolvedValue([lift(day(20), 5000), lift(day(3), 5000)])
    return get('view=recovery-vs-strength&metric=temp')
  }
  const total = (b: { buckets: { count: number }[] }) => b.buckets.reduce((s, x) => s + x.count, 0)

  it('counts a night only the ring summary has a temperature for', async () => {
    getOuraDaily.mockResolvedValue([{ date: day(3), temperatureDeviation: 0.1 }])
    getOuraDailySummary.mockResolvedValue([{ date: day(20), tempDevC: 0.3 }])
    const body = await run()
    expect(total(body)).toBe(2) // the cloud night and the ring night
    expect(bucketOf(body, '0.2°C+')?.count).toBe(1)
  })

  it('still counts a cloud-only night', async () => {
    getOuraDaily.mockResolvedValue([{ date: day(3), temperatureDeviation: 0.1 }])
    const body = await run()
    expect(total(body)).toBe(1)
    expect(bucketOf(body, '-0.2–0.2°C')?.count).toBe(1)
  })

  it('takes the ring on a night both have', async () => {
    getOuraDaily.mockResolvedValue([{ date: day(3), temperatureDeviation: 0.1 }])
    getOuraDailySummary.mockResolvedValue([{ date: day(3), tempDevC: -0.4 }])
    const body = await run()
    expect(total(body)).toBe(1)
    expect(bucketOf(body, '<-0.2°C')?.count).toBe(1)
  })
})
