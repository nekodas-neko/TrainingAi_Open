// #4412 item 2, PR #4442. `computeEnergyBalance` answers a failed read with an empty one, as it always has;
// the optional callback only reports which read failed. Every existing caller's result is the same with or
// without it. Every read is a stub; no model.
import { describe, it, expect, vi } from 'vitest'
import type { WorkoutRepository } from '@/lib/data/repository'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

const SINGLE = new Set(['getNutritionTargets', 'getUserGoals', 'getUserById', 'getBodyFatCalibration', 'getLatestMeasuredRmr'])
const repoFailing = (fails: string[]) => new Proxy({}, {
  get: (_t, method: string) => async () => {
    if (fails.includes(method)) throw new Error(`${method} is down`)
    return SINGLE.has(method) ? null : method === 'getAvgBpmBySession' ? new Map() : []
  },
}) as unknown as WorkoutRepository

describe('computeEnergyBalance read failures', () => {
  it('names the reads that failed and returns the same result as without the callback', async () => {
    const { computeEnergyBalance } = await import('@/lib/health/energy-balance-service')
    const fails = ['listBodyMetrics', 'listFoodLogsSummary', 'getUserById', 'getAvgBpmBySession']
    const seen: string[] = []
    const withCallback = await computeEnergyBalance(repoFailing(fails), 'u1', 'Australia/Brisbane', '2026-12-09', r => seen.push(r))
    const without = await computeEnergyBalance(repoFailing(fails), 'u1', 'Australia/Brisbane', '2026-12-09')
    expect(JSON.stringify(withCallback)).toBe(JSON.stringify(without))
    expect(seen.sort()).toEqual(['body metrics', 'food', 'heart rate', 'profile'])
  })
  it('reports nothing when every read answers', async () => {
    const { computeEnergyBalance } = await import('@/lib/health/energy-balance-service')
    const seen: string[] = []
    await computeEnergyBalance(repoFailing([]), 'u1', 'Australia/Brisbane', '2026-12-09', r => seen.push(r))
    expect(seen).toEqual([])
  })
})
