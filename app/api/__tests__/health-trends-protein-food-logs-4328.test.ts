// #4328: the Protein per kg card read body_metrics only, so a user who logs meals in the app saw an
// empty card. Logged food goes first, then body_metrics, the rule /api/body-metadata follows.
import { describe, it, expect, vi } from 'vitest'

const TZ = 'Australia/Brisbane'
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u1', timezone: TZ } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils'
const today = todayInTz(TZ)
const d1 = shiftDateStr(today, -1)
const d2 = shiftDateStr(today, -2)
const d3 = shiftDateStr(today, -3)

vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    getOuraDaily: async () => [],
    getOuraDailyDerived: async () => [],
    // Newest first, as the adapter returns them. d1 imports 50 g; d2 only has a weight.
    listBodyMetrics: async () => [
      { date: d1, proteinG: 50 },
      { date: d2, weightKg: 80 },
      { date: d3, proteinG: 80 },
    ],
    getWorkoutSessionsFrom: async () => [],
    listActivityLogs: async () => [],
    listFoodLogsSummary: async () => [
      { date: d1, calories: 2000, proteinG: 160, carbsG: 200, fatG: 60 },
      { date: d2, calories: 1800, proteinG: 120, carbsG: 150, fatG: 50 },
    ],
  }),
}))

import { GET } from '@/app/api/health/trends/route'

describe('Health protein per kg trend (#4328)', () => {
  it('uses logged food first and body_metrics on days with no food', async () => {
    const { trends } = await (await GET()).json() as { trends: { date: string; proteinPerKg: number | null }[] }
    const by = Object.fromEntries(trends.map(t => [t.date, t.proteinPerKg]))
    expect(by[d1]).toBe(2) // 160 g food, not the imported 50 g
    expect(by[d2]).toBe(1.5) // food only, body row has no protein
    expect(by[d3]).toBe(1) // no food: the import
    expect(by[today]).toBeNull()
  })
})
