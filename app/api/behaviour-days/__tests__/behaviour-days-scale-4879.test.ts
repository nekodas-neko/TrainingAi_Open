/**
 * #4879 — Feel against score reads `readinessScore` as this route returns it: a day stored on the old readiness scale
 * is converted to the current one, a day already on it is not. Made-up numbers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Row = Record<string, unknown>
const getOuraDailyDerived = vi.fn(async (..._a: unknown[]): Promise<Row[]> => [])
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-a', timezone: 'Pacific/Auckland' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({
    listDayCheckins: async () => [],
    getOuraDailyDerived,
    listSupplementDaysTakenInRange: async () => [],
    countRatedSetAndFeltDays: async () => ({ ratedSetDays: 0, feltDays: 0 }),
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})
import { GET } from '@/app/api/behaviour-days/route'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-09T23:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('GET /api/behaviour-days readiness scale (#4879)', () => {
  it('converts an old-scale day and leaves a current-scale day as stored', async () => {
    getOuraDailyDerived.mockResolvedValue([
      { day: '2026-10-08', readinessScore: 60, sleepScore: 70, modelVersions: null, readinessContributors: { restingHeartRate: { score: 50 } } },
      { day: '2026-10-09', readinessScore: 60, sleepScore: 70, modelVersions: { readiness: 'v18:test' }, readinessContributors: { restingHeartRate: { score: 50 } } },
    ])
    const { days } = await (await GET(new Request('http://localhost/api/behaviour-days'))).json()
    const byDate = Object.fromEntries(days.map((d: { date: string }) => [d.date, d]))
    expect(byDate['2026-10-08'].readinessScore).toBeGreaterThan(60)
    expect(byDate['2026-10-09'].readinessScore).toBe(60)
  })
})
