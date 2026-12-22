// #4254: a night on /api/sleep-sessions carries the stored night HRV (`body_metrics.hrv_ms`, the HRV
// card's number) as `overnightHrvMs`, beside the source's own `averageHrvMs`. Made-up numbers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Fixed clock at local midday (Brisbane, UTC+10, no DST): the night ends at 11:00 on the same local
// day as the metric, so the result never depends on the hour the suite runs. (The old `now − 8 h` fixture
// failed in the hour after local midnight, when the night ended on the previous local day, #4299.)
const { NOW, DAY } = vi.hoisted(() => ({
  NOW: new Date('2026-12-02T02:00:00Z'), // 12:00 on 2026-12-02, Brisbane
  DAY: '2026-12-02',
}))

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4254', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/data', () => {
  const repo = {
    listSleepSessions: async () => [{
      id: 's1', date: DAY, ouraId: 'o1', durationHours: 7.2, averageHrvMs: 61,
      sleepStart: new Date(NOW.getTime() - 8 * 3600_000), sleepEnd: new Date(NOW.getTime() - 3600_000),
    }],
    getOuraDaily: async () => [],
    getSleepCoverageEnd: async () => null,
    listBodyMetrics: async () => [{ date: DAY, hrvMs: 54 }],
  }
  return { getRepository: async () => repo, getRepositoryAsync: async () => repo }
})

import { GET } from '@/app/api/sleep-sessions/route'

describe('/api/sleep-sessions night HRV (#4254)', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW) })
  afterEach(() => { vi.useRealTimers() })

  it("returns the stored night HRV beside the source's average", async () => {
    const rows = (await (await GET(new Request('http://localhost/api/sleep-sessions'))).json()) as { overnightHrvMs: number | null; averageHrvMs: number | null }[]
    expect(rows[0].overnightHrvMs).toBe(54)
    expect(rows[0].averageHrvMs).toBe(61)
  })
})
