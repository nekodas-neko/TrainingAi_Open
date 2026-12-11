import { describe, it, expect } from 'vitest'
import { buildChatTools } from '@/lib/ai-chat/tools'
import type { WorkoutRepository } from '@/lib/data/repository'

// #4310: two sessions on one day add up, as getDayOfWeekTrends counts them. Made-up numbers.
const ctx = { toolCallId: 't1', messages: [] }
const plain = async <T>(out: T | AsyncIterable<T> | PromiseLike<T | AsyncIterable<T>>) => (await out) as T

describe('getRecoveryVsPerformance with two sessions on one day (#4310)', () => {
  it('sums the day, so volume tracks HRV exactly', async () => {
    // Day totals 1000, 2000, 3000, 4000 against HRV 40..55; day one is two sessions of 500.
    const sessions = [
      ['2026-11-02', 500], ['2026-11-02', 500], ['2026-11-03', 2000], ['2026-11-04', 3000], ['2026-11-05', 4000],
    ].map(([d, volume]) => ({ startedAt: new Date(`${d}T02:00:00Z`), sessionRpe: 7, exercises: [{ volume }] }))
    const repo = {
      getWorkoutSessionsFrom: async () => sessions,
      listBodyMetrics: async () => ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'].map((date, i) => ({ date, hrvMs: 40 + 5 * i })),
      getOuraDailyDerived: async () => [],
    } as unknown as WorkoutRepository
    const tools = buildChatTools(repo, 'u1', 'Australia/Brisbane', '2026-11-11')
    const out = await plain(tools.getRecoveryVsPerformance.execute!({ days: 30 }, ctx))
    expect(out.hrvVsVolumeCorrelation).toBeCloseTo(1, 5)
  })
})
