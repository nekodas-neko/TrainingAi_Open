/**
 * #4738 `GET /api/trials/meal-sleep`. Made-up accounts and numbers only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const TZ = 'Australia/Brisbane'
type Sleep = { id: string; userId: string; date: string; sleepStart: Date; sleepEnd: Date; durationHours: number; createdAt: Date; onsetLatencySec?: number; lowestHeartRate?: number; averageHrvMs?: number }
const sleepBy: Record<string, Sleep[]> = {}
// Eaten times per account; the fake read answers like the real one: the latest inside each window.
const mealsBy: Record<string, Date[]> = {}
const seen: { sleepFrom?: string; windows?: { from: Date; to: Date }[] } = {}
let sessionUser: { id: string; timezone?: string } | null = null
let allowed = true
let authThrows = false
let limitThrows = false

vi.mock('@/auth', () => ({ auth: async () => { if (authThrows) throw new Error('auth store down'); return sessionUser ? { user: sessionUser } : null } }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => { if (limitThrows) throw new Error('limiter down'); return allowed } }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({
    listSleepSessions: async (u: string, from: string) => { seen.sleepFrom = from; return sleepBy[u] ?? [] },
    latestMealInWindows: async (u: string, windows: { from: Date; to: Date }[]) => {
      seen.windows = windows
      return windows.map((w) => (mealsBy[u] ?? []).filter((d) => d >= w.from && d <= w.to).sort((a, b) => b.getTime() - a.getTime())[0] ?? null)
    },
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/trials/meal-sleep/route'

const req = (qs = '') => new Request(`http://localhost/api/trials/meal-sleep${qs}`)
// Brisbane is UTC+10: local 23:00 on the 10th is 13:00Z on the 10th.
const night = (user: string, date: string, startUtc: string, extra: Partial<Sleep> = {}): Sleep => {
  const sleepStart = new Date(startUtc)
  return { id: `${user}-${date}`, userId: user, date, sleepStart, sleepEnd: new Date(sleepStart.getTime() + 7 * 3_600_000), durationHours: 7, createdAt: sleepStart, ...extra }
}

describe('GET /api/trials/meal-sleep', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-20T02:00:00Z'))
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = true
    authThrows = false
    limitThrows = false
    for (const m of [sleepBy, mealsBy]) for (const k of Object.keys(m)) delete m[k]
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
    const bad = await GET(req('?nights=x'))
    expect(bad.status).toBe(400)
    expect(bad.headers.get('Cache-Control')).toBe('private, no-store')
    for (const which of ['auth', 'limiter'] as const) {
      authThrows = which === 'auth'
      limitThrows = which === 'limiter'
      const res = await GET(req())
      expect(res.status).toBe(500)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    }
  })

  it('bounds nights to 1 to 60 and reads that far back', async () => {
    for (const bad of ['0', '61', '1.5', '-1']) expect((await GET(req(`?nights=${bad}`))).status).toBe(400)
    expect((await GET(req('?nights=60'))).status).toBe(200)
    await GET(req())
    // 2026-11-20 minus 30 nights is 2026-10-21; sleep is read from the day before.
    expect(seen.sleepFrom).toBe('2026-10-20')
  })

  it('takes the last food eaten that evening, through to a sleep start after midnight', async () => {
    sleepBy['acct-a'] = [
      // Sleep start 23:00 local on the 10th; dinner eaten 20:00 local on the 10th: 3 h before.
      night('acct-a', '2026-11-11', '2026-11-10T13:00:00Z', { onsetLatencySec: 600, lowestHeartRate: 48, averageHrvMs: 70 }),
      // Sleep start 01:30 local on the 12th (the evening is the 11th); a snack at 22:00 local on the 11th.
      night('acct-a', '2026-11-12', '2026-11-11T15:30:00Z'),
    ]
    mealsBy['acct-a'] = [new Date('2026-11-10T10:00:00Z'), new Date('2026-11-11T12:00:00Z')]
    const body = await (await GET(req())).json()
    expect(body.nights).toEqual([
      { date: '2026-11-11', sleepStart: '2026-11-10T13:00:00.000Z', lastMealAt: '2026-11-10T10:00:00.000Z', onsetLatencySec: 600, lowestHeartRate: 48, averageHrvMs: 70 },
      { date: '2026-11-12', sleepStart: '2026-11-11T15:30:00.000Z', lastMealAt: '2026-11-11T12:00:00.000Z', onsetLatencySec: null, lowestHeartRate: null, averageHrvMs: null },
    ])
  })

  it('has no last meal for a night with no food after midday, or only food eaten after bed', async () => {
    sleepBy['acct-a'] = [
      night('acct-a', '2026-11-11', '2026-11-10T13:00:00Z'),
      night('acct-a', '2026-11-13', '2026-11-12T13:00:00Z'),
    ]
    mealsBy['acct-a'] = [
      // 11:00 local on the evening day: before midday.
      new Date('2026-11-10T01:00:00Z'),
      // Eaten 23:30 local on the 12th, after the 23:00 sleep start.
      new Date('2026-11-12T13:30:00Z'),
    ]
    const body = await (await GET(req())).json()
    expect(body.nights.map((n: { lastMealAt: unknown }) => n.lastMealAt)).toEqual([null, null])
  })

  it('uses the snack eaten after midnight, not the earlier dinner, and not the breakfast after waking', async () => {
    // Sleep start 01:00 local on the 12th (15:00Z on the 11th). Dinner 18:30 local on the 11th, snack 00:30
    // local on the 12th, breakfast 07:30 local on the 12th (after bed).
    sleepBy['acct-a'] = [night('acct-a', '2026-11-12', '2026-11-11T15:00:00Z')]
    mealsBy['acct-a'] = [new Date('2026-11-11T08:30:00Z'), new Date('2026-11-11T14:30:00Z'), new Date('2026-11-11T21:30:00Z')]
    const body = await (await GET(req())).json()
    expect(body.nights[0].lastMealAt).toBe('2026-11-11T14:30:00.000Z')
  })

  it('never reads another account, a nap or a night marked partial', async () => {
    sleepBy['acct-b'] = [night('acct-b', '2026-11-11', '2026-11-10T13:00:00Z')]
    sleepBy['acct-a'] = [
      night('acct-a', '2026-11-15', '2026-11-15T03:00:00Z', { durationHours: 1 }), // 13:00 local: a nap
      { ...night('acct-a', '2026-11-17', '2026-11-16T13:00:00Z'), partialNightAt: new Date('2026-11-17T01:00:00Z') } as Sleep,
    ]
    const body = await (await GET(req())).json()
    expect(body.nights).toEqual([])
  })

  it('refuses a parameter it does not know', async () => {
    const res = await GET(req('?userId=acct-b'))
    expect(res.status).toBe(400)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })
})
