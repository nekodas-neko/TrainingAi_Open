/**
 * #4879 — `GET /api/behaviour-days` also returns the person's own morning check-in answers, with their
 * `touched` flags and the context tag. Two made-up accounts: one never sees the other's mornings.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Row = Record<string, unknown>
const MORNINGS: Record<string, Row[]> = {
  'u-a': [{ logDate: '2026-10-09', perceivedRecovery: 2, perceivedRecoveryTouched: true, sleepQualityFeel: 3, sleepQualityFeelTouched: false, illnessContext: 'alcohol' }],
  'u-b': [{ logDate: '2026-10-09', perceivedRecovery: 5, perceivedRecoveryTouched: true, sleepQualityFeel: 5, sleepQualityFeelTouched: true, illnessContext: 'poor_sleep' }],
}
const listDayCheckins = vi.fn(async (userId: string, _from: string, _to: string, phase: string) =>
  phase === 'morning' ? (MORNINGS[userId] ?? []) : [])
let sessionUser: { id: string; timezone?: string } | null = { id: 'u-a', timezone: 'Pacific/Auckland' }
vi.mock('@/auth', () => ({ auth: async () => (sessionUser ? { user: sessionUser } : null) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({
    listDayCheckins,
    getOuraDailyDerived: async () => [],
    listSupplementDaysTakenInRange: async () => [],
    countRatedSetAndFeltDays: async () => ({ ratedSetDays: 0, feltDays: 0 }),
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/behaviour-days/route'
const get = async (qs = '') => (await (await GET(new Request(`http://localhost/api/behaviour-days${qs}`))).json()) as { days: Row[] }
const day = (days: Row[], date: string) => days.find((d) => d.date === date)!

beforeEach(() => {
  vi.clearAllMocks()
  sessionUser = { id: 'u-a', timezone: 'Pacific/Auckland' }
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-09T23:00:00Z')) // local midday, 10 Oct, Auckland
})
afterEach(() => vi.useRealTimers())

describe('GET /api/behaviour-days morning answers (#4879)', () => {
  it('returns the morning scales, their touched flags and the tag, by local day', async () => {
    const { days } = await get()
    expect(day(days, '2026-10-09')).toMatchObject({
      perceivedRecovery: 2, perceivedRecoveryTouched: true,
      sleepQualityFeel: 3, sleepQualityFeelTouched: false,
      illnessContext: 'alcohol', hasMorningCheckin: true,
    })
  })

  it('marks a day with no morning row as no row, not as an untagged morning', async () => {
    const { days } = await get()
    expect(day(days, '2026-10-08')).toMatchObject({
      perceivedRecovery: null, perceivedRecoveryTouched: false, illnessContext: null, hasMorningCheckin: false,
    })
  })

  it('never shows one account the other’s mornings', async () => {
    const a = await get()
    sessionUser = { id: 'u-b', timezone: 'Pacific/Auckland' }
    const b = await get('?userId=u-a')
    expect(day(a.days, '2026-10-09').illnessContext).toBe('alcohol')
    expect(day(b.days, '2026-10-09')).toMatchObject({ perceivedRecovery: 5, illnessContext: 'poor_sleep' })
    const morningCalls = listDayCheckins.mock.calls.filter((c) => c[3] === 'morning')
    expect([...new Set(morningCalls.map((c) => c[0]))]).toEqual(['u-a', 'u-b'])
    expect(morningCalls.every((c, i) => c[0] === (i < morningCalls.length / 2 ? 'u-a' : 'u-b'))).toBe(true)
  })

  it('reads the morning check-ins once, over a range that holds both the days and the coverage span (#4890)', async () => {
    await get()
    await get('?days=7')
    const calls = listDayCheckins.mock.calls.filter((c) => c[3] === 'morning')
    expect(calls).toHaveLength(2)
    expect(calls[0].slice(1, 3)).toEqual(['2026-07-13', '2026-10-10'])
    // 7 days is narrower than the 30-day coverage span, so the one read starts at the span's first day.
    expect(calls[1].slice(1, 3)).toEqual(['2026-09-10', '2026-10-10'])
  })
})
