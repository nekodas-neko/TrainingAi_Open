// #4254: the sleep insight's "Overnight HRV" is the night's `body_metrics.hrv_ms`, the number the
// HRV card shows, not Oura's average off the sleep row. Made-up numbers: ours 54, Oura's 61.
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000004254', timezone: 'Australia/Brisbane' } })),
}))

vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    upsertAiHealthInsight: async () => undefined,
    getOuraDaily: async () => [],
    getOuraDailyDerived: async () => [{ day: '2026-11-10', sleepScore: 77, sleepContributors: null }],
    getOuraDailySummary: async () => [],
    getOuraCloudSwitchDay: async () => null,
    listSleepSessions: async () => [{
      date: '2026-11-10', durationHours: 7.2, efficiency: 90, averageHrvMs: 61, avgHeartRate: 55,
      sleepStart: new Date('2026-11-09T13:00:00Z'), sleepEnd: new Date('2026-11-09T20:30:00Z'),
    }],
    listBodyMetrics: async () => [{ date: '2026-11-10', hrvMs: 54, restingHeartRate: 50 }],
    getWorkoutSessionsFrom: async () => [],
    getUserById: async () => null,
    getUserGoals: async () => ({ stepsGoal: null }),
  }),
}))

describe('the sleep insight names the stored night HRV (#4254)', () => {
  it('says 54 ms, the HRV card\'s number, not Oura\'s 61', async () => {
    const { POST } = await import('../route')
    const res = await POST(new Request('http://localhost/api/ai/health-insight', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'sleep', date: '2026-11-10' }),
    }))
    const text = JSON.stringify(await res.json())
    expect(text).toMatch(/HRV[^"]*54 ms/)
    expect(text).not.toContain('61 ms')
  })
})
