/**
 * #4767 `GET /api/trials/eating-window`. Made-up accounts and times only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const TZ = 'Australia/Brisbane'
type Row = { date: string; firstAt: Date; lastAt: Date; meals: number; backfilled: number }
const rowsBy: Record<string, Row[]> = {}
const seen: { args?: unknown[] } = {}
let sessionUser: { id: string; timezone?: string } | null = null
let allowed = true
let authThrows = false
let limitThrows = false
let repoThrows = false

vi.mock('@/auth', () => ({ auth: async () => { if (authThrows) throw new Error('auth store down'); return sessionUser ? { user: sessionUser } : null } }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => { if (limitThrows) throw new Error('limiter down'); return allowed } }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({
    eatingWindowDays: async (...args: unknown[]) => {
      if (repoThrows) throw new Error('db down')
      seen.args = args
      return rowsBy[args[0] as string] ?? []
    },
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/trials/eating-window/route'

const req = (qs = '') => new Request(`http://localhost/api/trials/eating-window${qs}`)
const day = (date: string, first: string, last: string, meals = 3, backfilled = 0): Row => ({ date, firstAt: new Date(first), lastAt: new Date(last), meals, backfilled })

describe('GET /api/trials/eating-window', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-20T02:00:00Z'))
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = true
    authThrows = false
    limitThrows = false
    repoThrows = false
    for (const k of Object.keys(rowsBy)) delete rowsBy[k]
  })
  afterEach(() => { vi.useRealTimers() })

  it('answers private, no-store on 401, 429, 400 and 500', async () => {
    sessionUser = null
    const denied = await GET(req())
    expect(denied.status).toBe(401)
    expect(denied.headers.get('Cache-Control')).toBe('private, no-store')
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = false
    const limited = await GET(req())
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Cache-Control')).toBe('private, no-store')
    allowed = true
    const bad = await GET(req('?days=x'))
    expect(bad.status).toBe(400)
    expect(bad.headers.get('Cache-Control')).toBe('private, no-store')
    for (const which of ['auth', 'limiter', 'repo'] as const) {
      authThrows = which === 'auth'
      limitThrows = which === 'limiter'
      repoThrows = which === 'repo'
      const res = await GET(req())
      expect(res.status).toBe(500)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    }
  })

  it('bounds days to 1 to 60 and reads that far back in the person’s zone', async () => {
    for (const bad of ['0', '61', '1.5', '-1']) expect((await GET(req(`?days=${bad}`))).status).toBe(400)
    expect((await GET(req('?days=60'))).status).toBe(200)
    await GET(req())
    // 12:00 UTC on the 20th is noon... here 02:00Z is 12:00 local on 2026-11-20; 30 days back is 2026-10-21.
    expect(seen.args).toEqual(['acct-a', '2026-10-21', '2026-11-20', TZ])
  })

  it('answers the first and last eaten time of each day as instants, with the meal and backfilled counts', async () => {
    rowsBy['acct-a'] = [
      day('2026-11-18', '2026-11-17T21:30:00Z', '2026-11-18T10:15:00Z'),
      // A snack at 00:30 local on the 19th is the 19th's first food: the day carries it, the 18th does not.
      day('2026-11-19', '2026-11-18T14:30:00Z', '2026-11-19T10:00:00Z', 4, 1),
    ]
    const body = await (await GET(req())).json()
    expect(body.days).toEqual([
      { date: '2026-11-18', firstAt: '2026-11-17T21:30:00.000Z', lastAt: '2026-11-18T10:15:00.000Z', meals: 3, backfilled: 0 },
      { date: '2026-11-19', firstAt: '2026-11-18T14:30:00.000Z', lastAt: '2026-11-19T10:00:00.000Z', meals: 4, backfilled: 1 },
    ])
  })

  it('asks only for the session’s own account, whatever the URL says', async () => {
    rowsBy['acct-b'] = [day('2026-11-18', '2026-11-17T21:30:00Z', '2026-11-18T10:15:00Z')]
    const body = await (await GET(req())).json()
    expect(body.days).toEqual([])
    expect((seen.args as unknown[])[0]).toBe('acct-a')
    expect((await GET(req('?userId=acct-b'))).status).toBe(400)
  })
})
