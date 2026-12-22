// #4412 item 2. The real energy balance, counted: how many repository reads one day of "calories burned"
// costs, so the 14-day limit on it is a number and not a guess. Every read answers empty; no model.
import { describe, it, expect, vi } from 'vitest'
import type { WorkoutRepository } from '@/lib/data/repository'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

const SINGLE = new Set(['getNutritionTargets', 'getUserGoals', 'getUserById', 'getBodyFatCalibration', 'getLatestMeasuredRmr'])

describe('one energy balance', () => {
  it('reads a bounded number of times, and the tool makes one per day', async () => {
    const reads: string[] = []
    const repo = new Proxy({}, {
      get: (_t, method: string) => async () => { reads.push(method); return SINGLE.has(method) ? null : method === 'getAvgBpmBySession' ? new Map() : [] },
    }) as unknown as WorkoutRepository
    const { computeEnergyBalance } = await import('@/lib/health/energy-balance-service')
    await computeEnergyBalance(repo, 'u1', 'Australia/Brisbane', '2026-12-09')
    const perDay = reads.length
    expect(perDay).toBeGreaterThan(5)
    expect(perDay).toBeLessThan(40)
    reads.length = 0
    const { trendSeries } = await import('../trend-series')
    await trendSeries(repo, 'u1', 'Australia/Brisbane', '2026-12-09', { metric: 'eaten_vs_burned', bucket: 'day', days: 14, fromDate: null, toDate: null, byMuscle: null })
    expect(reads.length).toBe(perDay * 14)
  })
})
