/**
 * #4804 `GET /api/trials/meal-sessions`. Made-up accounts and numbers only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const TZ = 'Australia/Brisbane'
type Ws = { id: string; startedAt: Date; completedAt?: Date; exercises: { exerciseName: string }[] }
type Food = { minutesSinceFood: number | null; minutesToFood: number | null; proteinAfterG: number; foodsAfter: number; backfilled: number }
const sessionsBy: Record<string, Ws[]> = {}
const foodBy: Record<string, Food[]> = {}
const seen: { from?: Date; spans?: { startedAt: Date; endedAt: Date }[]; user?: string; tz?: string; look?: number; protein?: number } = {}
let sessionUser: { id: string; timezone?: string } | null = null
let allowed = true
let authThrows = false
let limitThrows = false

vi.mock('@/auth', () => ({ auth: async () => { if (authThrows) throw new Error('auth store down'); return sessionUser ? { user: sessionUser } : null } }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => { if (limitThrows) throw new Error('limiter down'); return allowed } }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({
    getWorkoutSessionsFrom: async (u: string, from: Date) => { seen.from = from; return sessionsBy[u] ?? [] },
    foodAroundSessions: async (u: string, spans: { startedAt: Date; endedAt: Date }[], tz: string, look: number, protein: number) => {
      Object.assign(seen, { spans, user: u, tz, look, protein })
      return spans.map((_, i) => (foodBy[u] ?? [])[i] ?? { minutesSinceFood: null, minutesToFood: null, proteinAfterG: 0, foodsAfter: 0, backfilled: 0 })
    },
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/trials/meal-sessions/route'

const req = (qs = '') => new Request(`http://localhost/api/trials/meal-sessions${qs}`)
const sess = (id: string, startUtc: string, endUtc: string | undefined, exercises = 1): Ws => ({
  id,
  startedAt: new Date(startUtc),
  completedAt: endUtc ? new Date(endUtc) : undefined,
  exercises: Array.from({ length: exercises }, () => ({ exerciseName: 'Back Squat' })),
})

describe('GET /api/trials/meal-sessions', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T02:00:00Z'))
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = true
    authThrows = false
    limitThrows = false
    for (const m of [sessionsBy, foodBy]) for (const k of Object.keys(m)) delete m[k]
    for (const k of Object.keys(seen)) delete (seen as Record<string, unknown>)[k]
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
    for (const which of ['auth', 'limiter'] as const) {
      authThrows = which === 'auth'
      limitThrows = which === 'limiter'
      const res = await GET(req())
      expect(res.status).toBe(500)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    }
    authThrows = false
    limitThrows = false
    const ok = await GET(req())
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('refuses a parameter it does not know, and bounds days to 1 to 60', async () => {
    const res = await GET(req('?userId=acct-b'))
    expect(res.status).toBe(400)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    for (const bad of ['0', '61', '1.5', '-1', '']) expect((await GET(req(`?days=${bad}`))).status).toBe(400)
    expect((await GET(req('?days=60'))).status).toBe(200)
  })

  it('reads the signed-in account only, from local midnight 30 days back, and asks for 12 h either side and 3 h of protein', async () => {
    sessionsBy['acct-b'] = [sess('b1', '2026-12-05T02:00:00Z', '2026-12-05T03:00:00Z')]
    sessionsBy['acct-a'] = [sess('a1', '2026-12-05T02:00:00Z', '2026-12-05T03:00:00Z')]
    await GET(req())
    expect(seen.user).toBe('acct-a')
    expect(seen.tz).toBe(TZ)
    // 2026-12-09 minus 30 days is 2026-11-09, local midnight in Brisbane (UTC+10).
    expect(seen.from?.toISOString()).toBe('2026-11-08T14:00:00.000Z')
    expect(seen.look).toBe(12 * 3_600_000)
    expect(seen.protein).toBe(3 * 3_600_000)
    expect(seen.spans).toHaveLength(1)
  })

  it('gives only totals per session: no food row, name or time', async () => {
    sessionsBy['acct-a'] = [sess('a1', '2026-12-05T02:00:00Z', '2026-12-05T03:10:00Z')]
    foodBy['acct-a'] = [{ minutesSinceFood: 95, minutesToFood: 52, proteinAfterG: 31.04, foodsAfter: 2, backfilled: 0 }]
    const res = await GET(req())
    const body = await res.json()
    expect(body).toEqual({
      sessions: [{
        date: '2026-12-05',
        startedAt: '2026-12-05T02:00:00.000Z',
        endedAt: '2026-12-05T03:10:00.000Z',
        minutesSinceFood: 95,
        minutesToFood: 52,
        proteinAfterG: 31,
        foodsAfter: 2,
        backfilled: 0,
      }],
    })
  })

  it('leaves out an unfinished session, one with no exercises and one that ends before it starts, and orders by start', async () => {
    sessionsBy['acct-a'] = [
      sess('late', '2026-12-07T02:00:00Z', '2026-12-07T03:00:00Z'),
      sess('open', '2026-12-06T02:00:00Z', undefined),
      sess('empty', '2026-12-06T02:00:00Z', '2026-12-06T03:00:00Z', 0),
      sess('backwards', '2026-12-06T04:00:00Z', '2026-12-06T03:00:00Z'),
      sess('early', '2026-12-05T02:00:00Z', '2026-12-05T03:00:00Z'),
    ]
    const body = await (await GET(req())).json()
    expect(body.sessions.map((s: { date: string }) => s.date)).toEqual(['2026-12-05', '2026-12-07'])
  })

  it('answers the 62 latest sessions at most', async () => {
    sessionsBy['acct-a'] = Array.from({ length: 70 }, (_, i) => sess(`s${i}`, new Date(Date.UTC(2026, 10, 10) + i * 3_600_000 * 8).toISOString(), new Date(Date.UTC(2026, 10, 10) + i * 3_600_000 * 8 + 3_600_000).toISOString()))
    const body = await (await GET(req())).json()
    expect(body.sessions).toHaveLength(62)
    expect(body.sessions[0].startedAt).toBe(new Date(Date.UTC(2026, 10, 10) + 8 * 3_600_000 * 8).toISOString())
  })

  it('an account with no sessions gets an empty list and no food read of its own', async () => {
    const body = await (await GET(req())).json()
    expect(body).toEqual({ sessions: [] })
  })
})
