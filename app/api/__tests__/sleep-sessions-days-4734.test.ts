// #4734: /api/sleep-sessions reads 30 days back, and up to 60 when the caller asks (the weekday-versus-weekend
// trial looks back 8 weeks). Any other value gives the 30. Made-up account.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const asked: { from: string; to: string }[] = []
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4734', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/data', () => {
  const repo = {
    listSleepSessions: async (_u: string, from: string, to: string) => { asked.push({ from, to }); return [] },
    getOuraDaily: async () => [],
    getSleepCoverageEnd: async () => null,
    listBodyMetrics: async () => [],
  }
  return { getRepository: async () => repo, getRepositoryAsync: async () => repo }
})

import { GET } from '@/app/api/sleep-sessions/route'

const get = (qs: string) => GET(new Request(`http://localhost/api/sleep-sessions${qs}`))

describe('/api/sleep-sessions days (#4734)', () => {
  beforeEach(() => { asked.length = 0; vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-09T02:00:00Z')) }) // local midday
  afterEach(() => { vi.useRealTimers() })

  it('reads 30 days by default and up to 60 on request, and ignores anything else', async () => {
    await get('')
    await get('')
    await get('?days=56')
    await get('?days=60')
    await get('?days=61')
    await get('?days=abc')
    await get('?days=10')
    expect(asked.map((a) => a.from)).toEqual([
      '2026-11-09', '2026-11-09', '2026-10-14', '2026-10-10', '2026-11-09', '2026-11-09', '2026-11-09',
    ])
    expect(new Set(asked.map((a) => a.to))).toEqual(new Set(['2026-12-09']))
  })
})
