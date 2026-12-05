// #4254: a night on /api/sleep-sessions carries the stored night HRV (`body_metrics.hrv_ms`, the HRV
// card's number) as `overnightHrvMs`, beside the source's own `averageHrvMs`. Made-up numbers.
import { describe, expect, it, vi } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4254', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/data', () => {
  const day = todayInTz('Australia/Brisbane')
  const repo = {
    listSleepSessions: async () => [{
      id: 's1', date: day, ouraId: 'o1', durationHours: 7.2, averageHrvMs: 61,
      sleepStart: new Date(Date.now() - 8 * 3600_000), sleepEnd: new Date(Date.now() - 3600_000),
    }],
    getOuraDaily: async () => [],
    getSleepCoverageEnd: async () => null,
    listBodyMetrics: async () => [{ date: day, hrvMs: 54 }],
  }
  return { getRepository: async () => repo, getRepositoryAsync: async () => repo }
})

import { GET } from '@/app/api/sleep-sessions/route'

describe('/api/sleep-sessions night HRV (#4254)', () => {
  it("returns the stored night HRV beside the source's average", async () => {
    const rows = (await (await GET()).json()) as { overnightHrvMs: number | null; averageHrvMs: number | null }[]
    expect(rows[0].overnightHrvMs).toBe(54)
    expect(rows[0].averageHrvMs).toBe(61)
  })
})
