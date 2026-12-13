/**
 * #4625 — `GET /api/year-review?from=&to=` reads one month. The window runs from the user's local
 * midnight on `from` to the local midnight after `to` (exclusive), so a month boundary in a zone ahead
 * of UTC and a month holding a DST change both land on the right instants. Made-up users and numbers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { aestMidnight } from '@trainingai/shared/date-utils'

type Row = Record<string, unknown>
const getYearReviewTotals = vi.fn(async (..._a: unknown[]) => ({ sessionCount: 3, totalSets: 30, totalVolumeKg: 12345.6, totalMinutes: 180 }) as Row)
const getYearReviewTopExercises = vi.fn(async (..._a: unknown[]) => [] as Row[])
const listRecentPersonalRecords = vi.fn(async (..._a: unknown[]) => [{ exerciseName: 'Squat', estimated1rm: 100, exerciseType: null }] as Row[])
const getSessionLoadsFrom = vi.fn(async (..._a: unknown[]) => [] as Row[])

let sessionUser: { id: string; timezone?: string } | null = { id: 'u-1', timezone: 'Pacific/Auckland' }
vi.mock('@/auth', () => ({ auth: async () => (sessionUser ? { user: sessionUser } : null) }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({ getYearReviewTotals, getYearReviewTopExercises, listRecentPersonalRecords, getSessionLoadsFrom })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/year-review/route'

const req = (qs: string) => new Request(`http://localhost/api/year-review${qs}`)

beforeEach(() => {
  vi.clearAllMocks()
  sessionUser = { id: 'u-1', timezone: 'Pacific/Auckland' }
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-13T02:00:00Z')) // local midday-ish in Auckland
})
afterEach(() => vi.useRealTimers())

describe('GET /api/year-review month window (#4625)', () => {
  it('reads a finished month between local midnights in a zone ahead of UTC', async () => {
    const res = await GET(req('?from=2026-11-01&to=2026-11-30'))
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const from = aestMidnight(2026, 11, 1, 'Pacific/Auckland')
    const to = aestMidnight(2026, 12, 1, 'Pacific/Auckland')
    // Auckland is UTC+13 in summer: 1 Nov local is 31 Oct 11:00 UTC, not 1 Nov 00:00 UTC.
    expect(from.toISOString()).toBe('2026-10-31T11:00:00.000Z')
    expect(getYearReviewTotals).toHaveBeenCalledWith('u-1', from, to)
    expect(getYearReviewTopExercises).toHaveBeenCalledWith('u-1', from, 5, to)
    expect(getSessionLoadsFrom).toHaveBeenCalledWith('u-1', from, to)
    // The records read takes an inclusive end: the last instant before the next local midnight.
    expect(listRecentPersonalRecords).toHaveBeenCalledWith('u-1', from, new Date(to.getTime() - 1))
    const body = await res.json()
    expect(body.totalVolumeKg).toBe(12346)
    expect(body.prCount).toBe(1)
    expect(body.window).toEqual({ from: '2026-11-01', to: '2026-11-30' })
  })

  it('handles a month that holds a DST change (a 25-hour day, a 31-day month)', async () => {
    sessionUser = { id: 'u-1', timezone: 'America/New_York' }
    await GET(req('?from=2026-11-01&to=2026-11-30'))
    const from = aestMidnight(2026, 11, 1, 'America/New_York')
    const to = aestMidnight(2026, 12, 1, 'America/New_York')
    // 1 Nov 2026 is the day the clocks go back: midnight is still EDT (04:00 UTC); 1 Dec is EST (05:00 UTC).
    expect(from.toISOString()).toBe('2026-11-01T04:00:00.000Z')
    expect(to.toISOString()).toBe('2026-12-01T05:00:00.000Z')
    expect(getYearReviewTotals).toHaveBeenCalledWith('u-1', from, to)
  })

  it('accepts slash dates and refuses half a window, a reversed one, a fake day and a huge span', async () => {
    expect((await GET(req('?from=2026/11/01&to=2026/11/30'))).status).toBe(200)
    for (const qs of ['?from=2026-11-01', '?to=2026-11-30', '?from=2026-11-30&to=2026-11-01', '?from=2026-02-31&to=2026-03-01', '?from=2024-01-01&to=2026-01-01', '?from=abc&to=def']) {
      expect((await GET(req(qs))).status, qs).toBe(400)
    }
  })

  it('is unauthorised without a session', async () => {
    sessionUser = null
    expect((await GET(req('?from=2026-11-01&to=2026-11-30'))).status).toBe(401)
  })

  it('without a window keeps the 365-day read, helpers called without an end', async () => {
    await GET(req(''))
    expect(getYearReviewTotals.mock.calls[0]).toHaveLength(2)
    expect(getSessionLoadsFrom.mock.calls[0]).toHaveLength(2)
  })

  it('echoes no window for the year read, so an old server and a year read look alike', async () => {
    expect('window' in (await (await GET(req(''))).json())).toBe(false)
  })
})

describe('GET /api/year-review plain read rate limit (#4687)', () => {
  it('allows 30 reads a minute per user, then answers 429 without touching the database', async () => {
    sessionUser = { id: 'u-rate-plain', timezone: 'Pacific/Auckland' }
    for (let i = 0; i < 30; i++) expect((await GET(req(''))).status).toBe(200)
    getYearReviewTotals.mockClear()
    expect((await GET(req(''))).status).toBe(429)
    expect(getYearReviewTotals).not.toHaveBeenCalled()
    // Another user is unaffected, and the windowed read keeps its own budget.
    sessionUser = { id: 'u-rate-other', timezone: 'Pacific/Auckland' }
    expect((await GET(req(''))).status).toBe(200)
    sessionUser = { id: 'u-rate-plain', timezone: 'Pacific/Auckland' }
    expect((await GET(req('?from=2026-11-01&to=2026-11-30'))).status).toBe(200)
  })
})
