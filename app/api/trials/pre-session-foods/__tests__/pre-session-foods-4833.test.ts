/**
 * #4833 `GET /api/trials/pre-session-foods`. Made-up accounts and numbers only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const TZ = 'Australia/Brisbane'
const SESSION = '11111111-1111-4111-8111-111111111111'
type Row = { workout: number; minutesBefore: number; quantity: number; backfilled: boolean; name: string; brand: string | null; servingSizeG: number; calories: number; proteinG: number; carbsG: number; fatG: number }
const answerBy: Record<string, { workouts: number; logs: Row[] }> = {}
const seen: { user?: string; id?: string; since?: Date; count?: number; tz?: string; near?: number; far?: number } = {}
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
    foodsBeforeSessions: async (user: string, id: string, since: Date, count: number, tz: string, near: number, far: number) => {
      if (repoThrows) throw new Error('db down')
      Object.assign(seen, { user, id, since, count, tz, near, far })
      return answerBy[user] ?? { workouts: 0, logs: [] }
    },
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/trials/pre-session-foods/route'

const req = (qs = `?sessionId=${SESSION}`) => new Request(`http://localhost/api/trials/pre-session-foods${qs}`)
const log = (workout: number, minutesBefore: number, over: Partial<Row> = {}): Row => ({
  workout, minutesBefore, quantity: 1, backfilled: false, name: 'Test banana', brand: null, servingSizeG: 120, calories: 105, proteinG: 1.3, carbsG: 27, fatG: 0.4, ...over,
})

describe('GET /api/trials/pre-session-foods', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T02:00:00Z'))
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = true
    authThrows = limitThrows = repoThrows = false
    for (const k of Object.keys(answerBy)) delete answerBy[k]
    for (const k of Object.keys(seen)) delete (seen as Record<string, unknown>)[k]
  })
  afterEach(() => { vi.useRealTimers() })

  it('answers private, no-store on 200, 400, 401, 429 and 500', async () => {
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
    const bad = await GET(req('?sessionId=x'))
    expect(bad.status).toBe(400)
    expect(bad.headers.get('Cache-Control')).toBe('private, no-store')
    for (const which of ['auth', 'limiter', 'repo'] as const) {
      authThrows = which === 'auth'
      limitThrows = which === 'limiter'
      repoThrows = which === 'repo'
      const res = await GET(req())
      expect(res.status).toBe(500)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(JSON.stringify(await res.json())).not.toContain('down')
    }
    authThrows = limitThrows = repoThrows = false
    const ok = await GET(req())
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('refuses a missing or unknown parameter, including a user id, and a session id that is not a UUID', async () => {
    for (const qs of ['', '?sessionId=', `?sessionId=${SESSION}&userId=acct-b`, `?sessionId=${SESSION}&last=50`, '?sessionId=1%27%20OR%201=1']) {
      expect((await GET(req(qs))).status).toBe(400)
    }
    expect(seen.user).toBeUndefined()
  })

  it('refuses a repeated sessionId, whatever its values, instead of reading the last one', async () => {
    const OTHER_SESSION = '22222222-2222-4222-8222-222222222222'
    for (const qs of [`?sessionId=${SESSION}&sessionId=${OTHER_SESSION}`, `?sessionId=${SESSION}&sessionId=${SESSION}`, `?sessionId=x&sessionId=${SESSION}`]) {
      const res = await GET(req(qs))
      expect(res.status).toBe(400)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    }
    expect(seen.user).toBeUndefined()
  })

  it('reads as the signed-in account, from local midnight 120 days back, for 5 workouts, 1 to 4 hours before', async () => {
    await GET(req())
    expect(seen.user).toBe('acct-a')
    expect(seen.id).toBe(SESSION)
    expect(seen.tz).toBe(TZ)
    // 2026-12-09 minus 120 days is 2026-08-11, local midnight in Brisbane (UTC+10).
    expect(seen.since?.toISOString()).toBe('2026-08-10T14:00:00.000Z')
    expect(seen.count).toBe(5)
    expect(seen.near).toBe(3_600_000)
    expect(seen.far).toBe(4 * 3_600_000)
  })

  it('gives totals only: foods with counts, minutes and portions, and no id, log or time of day', async () => {
    answerBy['acct-a'] = {
      workouts: 5,
      logs: [
        log(0, 80), log(1, 90), log(2, 100), log(3, 85),
        log(0, 110, { name: 'Test yogurt', servingSizeG: 200, proteinG: 10, carbsG: 8, quantity: 2 }),
        log(1, 130, { name: 'Test yogurt', servingSizeG: 200, proteinG: 10, carbsG: 8, quantity: 2 }),
        log(2, 130, { name: 'Test yogurt', servingSizeG: 200, proteinG: 10, carbsG: 8 }),
      ],
    }
    const body = await (await GET(req())).json()
    expect(body).toEqual({
      workouts: 5, withFood: 4, nothing: 1, unknown: 0, backfilledLogs: 0,
      foods: [
        { name: 'Test banana', brand: null, workouts: 4, minutesBefore: 88, proteinG: 1.3, carbsG: 27 },
        { name: 'Test yogurt', brand: null, workouts: 3, minutesBefore: 130, proteinG: 20, carbsG: 16 },
      ],
    })
    expect(Object.keys(body.foods[0]).sort()).toEqual(['brand', 'carbsG', 'minutesBefore', 'name', 'proteinG', 'workouts'])
  })

  it('the answer is the signed-in account’s, never another account’s', async () => {
    answerBy['acct-b'] = { workouts: 5, logs: [log(0, 90, { name: 'Other food' })] }
    const body = await (await GET(req())).json()
    expect(body).toEqual({ workouts: 0, withFood: 0, nothing: 0, unknown: 0, backfilledLogs: 0, foods: [] })
  })
})
