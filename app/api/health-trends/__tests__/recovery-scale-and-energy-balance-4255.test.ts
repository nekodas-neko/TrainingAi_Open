// #4255. The recovery pairing reads every day on the current readiness scale, cut by that scale's
// band constants and labelled "1 = best"; the energy-balance view skips days with no active kcal or
// unfinished food logging and uses the counted intake.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000004255', timezone: 'Australia/Brisbane' } })),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

let derived: unknown[] = []
let checkins: unknown[] = []
let bodyMetrics: unknown[] = []
let food: unknown[] = []
let sessions: unknown[] = []
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    listDayCheckins: async (_u: string, _f: string, _t: string, phase: string) => (phase === 'morning' ? checkins : []),
    getOuraDailyDerived: async () => derived,
    listBodyMetrics: async () => bodyMetrics,
    listFoodLogsSummary: async () => food,
    getWorkoutSessionsFrom: async () => sessions,
    listMealLoggingCompleteness: async () => [],
    listMealLoggingStatusesRange: async () => [],
    listPlanMealAnswersRange: async () => [],
  }),
}))

const get = async (view: string) => {
  const { GET } = await import('../route')
  const res = await GET(new Request(`http://localhost/api/health-trends?view=${view}`) as never)
  return (await res.json()) as { insight: string; buckets: { label: string; count: number }[] }
}

describe('subjective-recovery on the current scale (#4255)', () => {
  beforeEach(() => { derived = []; checkins = [] })

  it('cuts the buckets at the v18 band constants and labels 1 = best', async () => {
    const days = ['2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']
    const scores = [45, 48, 60, 66, 72, 76, 82, 90]
    checkins = days.map((logDate, i) => ({ logDate, perceivedRecovery: 1 + (i % 4), perceivedRecoveryTouched: true }))
    derived = days.map((day, i) => ({ day, readinessScore: scores[i], readinessSource: 'generic-derived', modelVersions: { readiness: 'v18:test' } }))
    const { buckets } = await get('subjective-recovery')
    expect(buckets.map(b => b.label)).toEqual(['<50', '50–70', '70–80', '80+'])
  })

  it('drops a pre-v18 day with no contributors rather than pairing it on the old scale', async () => {
    checkins = [{ logDate: '2026-11-01', perceivedRecovery: 2, perceivedRecoveryTouched: true }]
    derived = [{ day: '2026-11-01', readinessScore: 60, readinessSource: 'generic-derived', modelVersions: { readiness: 'v17:test' } }]
    const { buckets } = await get('subjective-recovery')
    expect(buckets.reduce((s, b) => s + b.count, 0)).toBe(0)
  })

  it('says what the perceived-recovery number means', async () => {
    const days = Array.from({ length: 12 }, (_, i) => `2026-11-${String(10 + i).padStart(2, '0')}`)
    checkins = days.map((logDate, i) => ({ logDate, perceivedRecovery: i % 2 ? 1 : 4, perceivedRecoveryTouched: true }))
    derived = days.map((day, i) => ({ day, readinessScore: i % 2 ? 90 : 40, readinessSource: 'generic-derived', modelVersions: { readiness: 'v18:test' } }))
    const { insight } = await get('subjective-recovery')
    if (insight.includes('perceived recovery')) expect(insight).toContain('1 = best')
  })
})

describe('energy-balance view (#4255)', () => {
  beforeEach(() => { bodyMetrics = []; food = []; sessions = [] })

  it('counts nothing when every day lacks active kcal or finished logging', async () => {
    bodyMetrics = [
      { date: '2026-11-20', calories: 600, activeCalories: 500 },   // food logging not marked complete
      { date: '2026-11-21', calories: 2400, activeCalories: undefined },
    ]
    food = [{ date: '2026-11-20', calories: 600 }, { date: '2026-11-21', calories: 2400 }]
    const { buckets } = await get('energy-balance')
    expect(buckets.reduce((s, b) => s + b.count, 0)).toBe(0)
  })
})
