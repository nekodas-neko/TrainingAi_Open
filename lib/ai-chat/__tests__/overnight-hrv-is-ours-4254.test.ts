import { describe, it, expect } from 'vitest'
import { buildChatTools } from '@/lib/ai-chat/tools'
import type { WorkoutRepository } from '@/lib/data/repository'

// #4254: "overnight HRV" is the night's `body_metrics.hrv_ms`, the number the HRV card shows. The sleep
// row's `average_hrv_ms` is Oura's own average (#3075) and differs by design. Made-up numbers: ours 54,
// Oura's 61.
const OURS = 54
const OURAS = 61
const ctx = { toolCallId: 't1', messages: [] }
const plain = async <T>(out: T | AsyncIterable<T> | PromiseLike<T | AsyncIterable<T>>) => (await out) as Exclude<T, { error: string }> // the tool's refusal branch is not under test here

const night = { date: '2026-11-10', durationHours: 7.2, efficiency: 90, averageHrvMs: OURAS, lowestHeartRate: 49, sleepStart: new Date('2026-11-09T13:00:00Z'), sleepEnd: new Date('2026-11-09T20:30:00Z') }

describe('the Coach says the night HRV the HRV card shows (#4254)', () => {
  it('getRecoveryData sends the stored night HRV on each night', async () => {
    const repo = {
      getOuraDaily: async () => [],
      listSleepSessions: async () => [night],
      listBodyMetrics: async () => [{ date: '2026-11-10', hrvMs: OURS }],
      getOuraDailyDerived: async () => [],
      getOuraCloudSwitchDay: async () => null,
      listActivityLogs: async () => [],
    } as unknown as WorkoutRepository
    const tools = buildChatTools(repo, 'u1', 'Australia/Brisbane', '2026-11-11')
    const out = await plain(tools.getRecoveryData.execute!({ fromDate: '2026-11-04', toDate: '2026-11-11' }, ctx))
    expect(out.sleepSessions?.[0].overnightHrvMs).toBe(OURS)
    expect(JSON.stringify(out.sleepSessions)).not.toContain(String(OURAS))
  })

  it('getRecoveryVsPerformance correlates the stored night HRV, not Oura\'s average', async () => {
    // Stored HRV rises with volume (+1); Oura's averages on the sleep rows fall with it (-1).
    const dates = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']
    const repo = {
      getWorkoutSessionsFrom: async () => dates.map((d, i) => ({
        startedAt: new Date(`${d}T02:00:00Z`), sessionRpe: 7, exercises: [{ volume: 1000 * (i + 1) }],
      })),
      listBodyMetrics: async () => dates.map((d, i) => ({ date: d, hrvMs: 40 + 5 * i })),
      listSleepSessions: async () => dates.map((d, i) => ({ ...night, date: d, averageHrvMs: 70 - 5 * i })),
      getOuraDailyDerived: async () => [],
    } as unknown as WorkoutRepository
    const tools = buildChatTools(repo, 'u1', 'Australia/Brisbane', '2026-11-11')
    const out = await plain(tools.getRecoveryVsPerformance.execute!({ days: 30 }, ctx))
    expect(out.pairedDays).toBe(4)
    expect(out.hrvVsVolumeCorrelation).toBeCloseTo(1, 5)
  })
})
