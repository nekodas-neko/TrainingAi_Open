/**
 * #4616 — `GET /api/behaviour-days`: the days the Behaviour insights trials compare, over up to 90
 * local days. Made-up users and numbers; the clock is held at local midday in a zone ahead of UTC,
 * where the local day and the UTC day differ, and the window spans a DST change.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Row = Record<string, unknown>
const listSupplements = vi.fn(async (..._a: unknown[]) => [{ id: 's-1' }, { id: 's-2' }] as Row[])
const listDayCheckins = vi.fn(async (..._a: unknown[]) => [] as Row[])
const getOuraDailyDerived = vi.fn(async (..._a: unknown[]) => [] as Row[])
const listSupplementLogsInRange = vi.fn(async (..._a: unknown[]) => [] as Row[])
let sessionUser: { id: string; timezone?: string } | null = { id: 'u-1', timezone: 'Pacific/Auckland' }
let limited = false
vi.mock('@/auth', () => ({ auth: async () => (sessionUser ? { user: sessionUser } : null) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => !limited }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({ listSupplements, listDayCheckins, getOuraDailyDerived, listSupplementLogsInRange })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/behaviour-days/route'
const get = (qs = '') => GET(new Request(`http://localhost/api/behaviour-days${qs}`))

beforeEach(() => {
  vi.clearAllMocks()
  sessionUser = { id: 'u-1', timezone: 'Pacific/Auckland' }
  limited = false
  vi.useFakeTimers()
  // 12:00 on 10 Oct 2026 in Auckland is 23:00 UTC on the 9th: the local day is not the UTC day.
  vi.setSystemTime(new Date('2026-10-09T23:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('GET /api/behaviour-days (#4616)', () => {
  it('answers 90 local days ending on the user’s today, oldest first, no-store', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const { days } = await res.json()
    expect(days).toHaveLength(90)
    expect(days[89].date).toBe('2026-10-10')
    expect(days[0].date).toBe('2026-07-13')
    // The window crosses Auckland's DST change (27 Sep 2026): still one row per calendar day.
    expect(new Set(days.map((d: { date: string }) => d.date)).size).toBe(90)
    expect(listDayCheckins).toHaveBeenCalledWith('u-1', '2026-07-13', '2026-10-10', 'evening')
    expect(getOuraDailyDerived).toHaveBeenCalledWith('u-1', '2026-07-13', '2026-10-10')
  })

  it('joins check-in answers, supplements taken once a day, and scores by local day', async () => {
    listDayCheckins.mockResolvedValue([{ logDate: '2026-10-09', lateHeavyMeal: 4, hydration: 2, barelyMoved: null }])
    getOuraDailyDerived.mockResolvedValue([{ day: '2026-10-10', readinessScore: 81, sleepScore: 77, modelVersions: { readiness: 'v18:test' }, readinessContributors: null }])
    listSupplementLogsInRange.mockImplementation(async (...a: unknown[]) =>
      a[1] === 's-1'
        ? [{ logDate: '2026-10-09', deletedAt: null }, { logDate: '2026-10-09', deletedAt: null }, { logDate: '2026-10-08', deletedAt: '2026-10-08T01:00:00Z' }]
        : [{ logDate: '2026-10-09', deletedAt: null }],
    )
    const { days } = await (await get()).json()
    const byDate = Object.fromEntries(days.map((d: { date: string }) => [d.date, d]))
    expect(byDate['2026-10-09']).toMatchObject({ lateHeavyMeal: 4, hydration: 2, barelyMoved: null, supplementsTaken: 2 })
    expect(byDate['2026-10-08'].supplementsTaken).toBe(0)
    expect(byDate['2026-10-10']).toMatchObject({ sleepScore: 77, lateHeavyMeal: null })
    expect(byDate['2026-10-10'].readinessScore).toBe(81)
  })

  it('takes a days window of 1 to 90 and refuses anything else', async () => {
    expect((await (await get('?days=14')).json()).days).toHaveLength(14)
    for (const qs of ['?days=0', '?days=91', '?days=abc', '?days=1.5']) expect((await get(qs)).status, qs).toBe(400)
  })

  it('is 401 without a session and 429 over the limit, and reads nothing either time', async () => {
    sessionUser = null
    expect((await get()).status).toBe(401)
    sessionUser = { id: 'u-1' }
    limited = true
    expect((await get()).status).toBe(429)
    expect(listDayCheckins).not.toHaveBeenCalled()
  })

  it('reads only the session’s own user', async () => {
    // The owner is never a parameter: a `userId` is an unknown key, refused rather than read.
    expect((await get('?userId=someone-else')).status).toBe(400)
    await get()
    expect(listDayCheckins.mock.calls[0][0]).toBe('u-1')
    expect(listSupplementLogsInRange.mock.calls.every((c) => c[0] === 'u-1')).toBe(true)
  })
})
