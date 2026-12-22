// #4328: `recovery-vs-strength` pooled HRV across devices while `hrv-volume` used the device in use
// (#4254, #4275), so the two insights sat on different baselines after a device switch.
import { describe, it, expect, vi } from 'vitest'

const TZ = 'Australia/Brisbane'
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u1', timezone: TZ } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

import { shiftDateStr, todayInTz, dateStrMidnightInTz } from '@trainingai/shared/date-utils'
const today = todayInTz(TZ)
const day = (n: number) => shiftDateStr(today, -n)

// Sessions at local midday, days 1..9 back; each lifts Bench at a different estimated 1RM.
const sessions = Array.from({ length: 9 }, (_, i) => {
  const date = day(i + 1)
  const startedAt = new Date(dateStrMidnightInTz(date, TZ).getTime() + 12 * 3_600_000)
  return { id: `s${i}`, startedAt, completedAt: new Date(startedAt.getTime() + 3_600_000), exercises: [{ exerciseName: 'Bench', estimated1rm: 90 + i * 2, volume: 1000 }] }
})
// Nights: the newest device (new) has only 3 nights in the 28 days, so it has no baseline of its
// own; the older device (old) has 9. Pooled, 12 nights would give a baseline.
const nights = [
  ...[1, 2, 3].map(n => ({ date: day(n), hrvMs: 60, hrvSource: 'new' })),
  ...[4, 5, 6, 7, 8, 9, 10, 11, 12].map(n => ({ date: day(n), hrvMs: 40 + n, hrvSource: 'old' })),
]
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    getWorkoutSessionsFrom: async () => sessions,
    listBodyMetrics: async () => nights,
    getOuraDaily: async () => [],
    getOuraDailySummary: async () => [],
  }),
}))

describe('recovery-vs-strength HRV baseline (#4328)', () => {
  it('scores only the device in use: 3 nights is too few for a baseline, so nothing pairs', async () => {
    const { GET } = await import('../route')
    const res = await GET(new Request('http://localhost/api/health-trends?view=recovery-vs-strength&metric=hrv') as never)
    const { buckets } = await res.json() as { buckets: { count: number }[] }
    expect(buckets.reduce((s, b) => s + b.count, 0)).toBe(0)
  })
})
