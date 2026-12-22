/**
 * #4734 deload look-back: `GET /api/deload-lookback`. Made-up accounts and numbers only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const TZ = 'Australia/Brisbane'
type Ex = { exerciseName: string; estimated1rm?: number }
type Ws = { startedAt: Date; isEarlyDeload: boolean; phaseType?: string; exercises: Ex[] }
const byUser: Record<string, Ws[]> = {}
let sessionUser: { id: string; timezone?: string } | null = null
let allowed = true
let authThrows = false
let limitThrows = false

vi.mock('@/auth', () => ({ auth: async () => { if (authThrows) throw new Error('auth store down'); return sessionUser ? { user: sessionUser } : null } }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => { if (limitThrows) throw new Error('limiter down'); return allowed } }))
vi.mock('@/lib/data', () => {
  const repo = async () => ({ getWorkoutSessionsFrom: async (u: string) => byUser[u] ?? [] })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/deload-lookback/route'

describe('GET /api/deload-lookback', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T02:00:00Z')) // local midday in Brisbane
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = true
    authThrows = false
    limitThrows = false
    for (const k of Object.keys(byUser)) delete byUser[k]
  })
  afterEach(() => { vi.useRealTimers() })

  it('answers private, no-store JSON when auth or the rate limiter throws', async () => {
    sessionUser = { id: 'acct-a', timezone: TZ }
    for (const which of ['auth', 'limiter'] as const) {
      authThrows = which === 'auth'
      limitThrows = which === 'limiter'
      const res = await GET()
      expect(res.status).toBe(500)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(typeof (await res.json()).error).toBe('string')
    }
  })

  it('is session-only, private and no-store, and limited', async () => {
    sessionUser = null
    const denied = await GET()
    expect(denied.status).toBe(401)
    expect(denied.headers.get('Cache-Control')).toBe('private, no-store')
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = false
    expect((await GET()).status).toBe(429)
  })

  it('flags a deload by phase or early flag, not testing, and keeps real main-lift estimates of the others only', async () => {
    byUser['acct-a'] = [
      { startedAt: new Date('2026-11-02T02:00:00Z'), isEarlyDeload: false, exercises: [{ exerciseName: 'Back Squat', estimated1rm: 100 }, { exerciseName: 'Leg Curl', estimated1rm: 40 }] },
      { startedAt: new Date('2026-11-09T02:00:00Z'), isEarlyDeload: false, phaseType: 'deload', exercises: [{ exerciseName: 'Back Squat', estimated1rm: 70 }] },
      { startedAt: new Date('2026-11-16T02:00:00Z'), isEarlyDeload: true, exercises: [{ exerciseName: 'Back Squat', estimated1rm: 70 }] },
      { startedAt: new Date('2026-11-23T02:00:00Z'), isEarlyDeload: false, phaseType: 'testing', exercises: [{ exerciseName: 'Back Squat', estimated1rm: 105 }, { exerciseName: 'Bench Press', estimated1rm: 0 }] },
      { startedAt: new Date('2026-11-30T02:00:00Z'), isEarlyDeload: false, exercises: [] },
    ]
    byUser['acct-b'] = [{ startedAt: new Date('2026-11-02T02:00:00Z'), isEarlyDeload: true, exercises: [{ exerciseName: 'Back Squat', estimated1rm: 999 }] }]
    const res = await GET()
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const body = await res.json()
    expect(body.sessions).toEqual([
      { date: '2026-11-02', deload: false, early: false },
      { date: '2026-11-09', deload: true, early: false },
      { date: '2026-11-16', deload: true, early: true },
      { date: '2026-11-23', deload: false, early: false },
    ])
    expect(body.lifts).toEqual([
      { date: '2026-11-02', exerciseName: 'Back Squat', estimated1rm: 100 },
      { date: '2026-11-23', exerciseName: 'Back Squat', estimated1rm: 105 },
    ])
  })
})
