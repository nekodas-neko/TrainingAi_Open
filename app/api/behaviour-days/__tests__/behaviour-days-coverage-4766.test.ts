/**
 * #4766 — `GET /api/behaviour-days` also counts, over the 30 local days ending yesterday, the days with a
 * morning check-in, a rated set and a tapped "how it felt" answer. Counts only. Made-up users and numbers; the
 * clock is held at local midday in a zone ahead of UTC.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Row = Record<string, unknown>
const listDayCheckins = vi.fn(async (..._a: unknown[]) => [] as Row[])
const getOuraDailyDerived = vi.fn(async (..._a: unknown[]) => [] as Row[])
const listSupplementDaysTakenInRange = vi.fn(async (..._a: unknown[]) => [] as Row[])
const countRatedSetAndFeltDays = vi.fn(async (..._a: unknown[]) => ({ ratedSetDays: 0, feltDays: 0 }))
let sessionUser: { id: string; timezone?: string } | null = { id: 'u-1', timezone: 'Pacific/Auckland' }
let limited = false
vi.mock('@/auth', () => ({ auth: async () => (sessionUser ? { user: sessionUser } : null) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => !limited }))
vi.mock('@/lib/observability/log-error', () => ({ logError: () => {} }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({ listDayCheckins, getOuraDailyDerived, listSupplementDaysTakenInRange, countRatedSetAndFeltDays })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/behaviour-days/route'
const get = (qs = '') => GET(new Request(`http://localhost/api/behaviour-days${qs}`))

beforeEach(() => {
  vi.clearAllMocks()
  sessionUser = { id: 'u-1', timezone: 'Pacific/Auckland' }
  limited = false
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-09T23:00:00Z')) // 10 Oct 12:00 in Auckland
})
afterEach(() => vi.useRealTimers())

describe('GET /api/behaviour-days coverage counts (#4766)', () => {
  it('counts the 30 local days ending yesterday, one morning check-in per day, for the session user', async () => {
    listDayCheckins.mockImplementation(async (...a: unknown[]) =>
      a[3] === 'morning' ? [{ logDate: '2026-10-08' }, { logDate: '2026-10-08' }, { logDate: '2026-10-09' }, { logDate: '2026-10-10' }, { logDate: '2026-09-09' }] : [])
    countRatedSetAndFeltDays.mockResolvedValue({ ratedSetDays: 4, feltDays: 2 })
    const body = await (await get()).json()
    expect(body.coverage).toEqual({ from: '2026-09-10', to: '2026-10-09', morningCheckinDays: 2, ratedSetDays: 4, feltDays: 2 })
    // One morning read serves the days and the coverage; today and days before the span are not counted.
    expect(listDayCheckins).toHaveBeenCalledWith('u-1', '2026-07-13', '2026-10-10', 'morning')
    expect(countRatedSetAndFeltDays).toHaveBeenCalledWith('u-1', '2026-09-10', '2026-10-09', 'Pacific/Auckland')
  })

  it('carries counts and never a value: no rating, answer or check-in field is in the coverage object', async () => {
    listDayCheckins.mockResolvedValue([{ logDate: '2026-10-08', wakeMood: 2, journal: 'private words' }])
    const body = await (await get()).json()
    expect(Object.keys(body.coverage).sort()).toEqual(['feltDays', 'from', 'morningCheckinDays', 'ratedSetDays', 'to'])
    expect(JSON.stringify(body.coverage)).not.toContain('private words')
  })

  it('a failed coverage count leaves the days answering, with coverage null', async () => {
    listDayCheckins.mockImplementation(async (...a: unknown[]) => (a[3] === 'evening' ? [{ logDate: '2026-10-08' }] : []))
    countRatedSetAndFeltDays.mockRejectedValue(new Error('connection terminated'))
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const body = await res.json()
    expect(body.coverage).toBeNull()
    expect(Array.isArray(body.days)).toBe(true)
    expect(body.days.length).toBeGreaterThan(0)
  })

  it('reads the owner from the session, never from a parameter', async () => {
    await get('?userId=someone-else&coverageDays=900')
    expect(countRatedSetAndFeltDays.mock.calls[0][0]).toBe('u-1')
    expect(listDayCheckins.mock.calls.every((c) => c[0] === 'u-1')).toBe(true)
    expect(countRatedSetAndFeltDays.mock.calls[0].slice(1, 3)).toEqual(['2026-09-10', '2026-10-09'])
  })

  it('answers private, no-store on 200, 400, 401, 429 and 500', async () => {
    const noStore = (r: Response) => r.headers.get('Cache-Control')
    expect(noStore(await get())).toBe('private, no-store')
    expect(noStore(await get('?days=0'))).toBe('private, no-store')
    limited = true
    expect(noStore(await get())).toBe('private, no-store')
    limited = false
    sessionUser = null
    expect(noStore(await get())).toBe('private, no-store')
    sessionUser = { id: 'u-1' }
    getOuraDailyDerived.mockRejectedValueOnce(new Error('db down'))
    const res = await get()
    expect(res.status).toBe(500)
    expect(noStore(res)).toBe('private, no-store')
    expect(JSON.stringify(await res.json())).not.toContain('db down')
  })
})
