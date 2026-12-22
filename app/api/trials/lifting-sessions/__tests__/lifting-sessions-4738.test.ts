/**
 * #4738 `GET /api/trials/lifting-sessions`. Made-up accounts and numbers only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const TZ = 'Australia/Brisbane'
type Ex = { exerciseName: string; estimated1rm?: number }
type Ws = { id: string; sessionId?: string; pausedSec?: number | null; startedAt: Date; completedAt?: Date; exercises: Ex[] }
const sessionsBy: Record<string, Ws[]> = {}
const derivedBy: Record<string, { day: string; readinessScore: number; readinessSource: string; modelVersions: unknown; readinessContributors: unknown }[]> = {}
const hrBy: Record<string, { workoutSessionId: string; avgBpm: number | null }[]> = {}
const seen: { from?: Date; limit?: number } = {}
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
    getOuraDailyDerived: async (u: string) => derivedBy[u] ?? [],
    getSetHrStatsSince: async (u: string, _since: Date, limit?: number) => { seen.limit = limit; return hrBy[u] ?? [] },
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { READINESS_MODEL_VERSION } from '@trainingai/shared/health/readiness-composite'
import { GET } from '@/app/api/trials/lifting-sessions/route'

const req = (qs = '') => new Request(`http://localhost/api/trials/lifting-sessions${qs}`)
const at = (day: string) => new Date(`${day}T02:00:00Z`) // local midday in Brisbane
const sess = (id: string, day: string, lifts: number[]): Ws => ({
  id,
  startedAt: at(day),
  completedAt: at(day),
  exercises: lifts.map((e) => ({ exerciseName: 'Back Squat', estimated1rm: e })),
})

describe('GET /api/trials/lifting-sessions', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-09T02:00:00Z'))
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = true
    authThrows = false
    limitThrows = false
    for (const m of [sessionsBy, derivedBy, hrBy]) for (const k of Object.keys(m)) delete m[k]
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
    const bad = await GET(req('?days=abc'))
    expect(bad.status).toBe(400)
    expect(bad.headers.get('Cache-Control')).toBe('private, no-store')
    for (const which of ['auth', 'limiter'] as const) {
      authThrows = which === 'auth'
      limitThrows = which === 'limiter'
      const res = await GET(req())
      expect(res.status).toBe(500)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(typeof (await res.json()).error).toBe('string')
    }
  })

  it('bounds days: 0, 401 and a fraction are refused, and 400 is read', async () => {
    for (const bad of ['0', '401', '2.5', '-3']) expect((await GET(req(`?days=${bad}`))).status).toBe(400)
    expect((await GET(req('?days=400'))).status).toBe(200)
  })

  it('reads the default 180 days back from the user’s local midnight', async () => {
    await GET(req())
    // 2026-12-09 local, minus 180 days = 2026-06-12, local midnight Brisbane (UTC+10)
    expect(seen.from?.toISOString()).toBe('2026-06-11T14:00:00.000Z')
    await GET(req('?days=30'))
    expect(seen.from?.toISOString()).toBe('2026-11-08T14:00:00.000Z')
  })

  it('gives each completed lifting session its day, readiness, strength against its own baseline and set heart rate', async () => {
    // Three squats of 100, 100 and 120 make the baseline 106.67; a 120 session is about +12.5%.
    sessionsBy['acct-a'] = [sess('s1', '2026-11-02', [100]), sess('s2', '2026-11-04', [100]), sess('s3', '2026-11-06', [120])]
    sessionsBy['acct-b'] = [sess('x1', '2026-11-06', [999])]
    derivedBy['acct-a'] = [{ day: '2026-11-06', readinessScore: 82, readinessSource: 'generic-derived', modelVersions: { readiness: READINESS_MODEL_VERSION }, readinessContributors: null }]
    hrBy['acct-a'] = [{ workoutSessionId: 's3', avgBpm: 110 }, { workoutSessionId: 's3', avgBpm: 120 }, { workoutSessionId: 's3', avgBpm: null }]
    const res = await GET(req())
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const body = await res.json()
    expect(body.sessions).toHaveLength(3)
    const last = body.sessions.find((s: { date: string }) => s.date === '2026-11-06')
    expect(last.readiness).toBe(82)
    expect(last.avgSetHr).toBe(115)
    expect(last.strengthPct).toBeCloseTo(12.5, 1)
    expect(last.startedAt).toBe('2026-11-06T02:00:00.000Z')
    expect(last.endedAt).toBe('2026-11-06T02:00:00.000Z')
    const first = body.sessions.find((s: { date: string }) => s.date === '2026-11-02')
    expect(first.readiness).toBeNull()
    expect(first.avgSetHr).toBeNull()
  })

  it('gives each session its completion time as endedAt, apart from its start (#4804)', async () => {
    sessionsBy['acct-a'] = [{ ...sess('e1', '2026-11-04', [100]), completedAt: new Date('2026-11-04T03:15:00Z') }]
    const body = await (await GET(req())).json()
    expect(body.sessions[0].startedAt).toBe('2026-11-04T02:00:00.000Z')
    expect(body.sessions[0].endedAt).toBe('2026-11-04T03:15:00.000Z')
  })

  it('gives each session its program session id and the seconds it was paused (#4816)', async () => {
    sessionsBy['acct-a'] = [
      { ...sess('p1', '2026-11-04', [100]), sessionId: 'prog-1', pausedSec: 300 },
      { ...sess('p2', '2026-11-05', [100]), pausedSec: Number.NaN },
    ]
    const body = await (await GET(req())).json()
    expect(body.sessions[0].sessionId).toBe('prog-1')
    expect(body.sessions[0].pausedSec).toBe(300)
    expect(body.sessions[1].sessionId).toBeNull()
    expect(body.sessions[1].pausedSec).toBeNull()
  })

  it('leaves out an unfinished session and one with no exercises, and never uses another account’s readiness', async () => {
    sessionsBy['acct-a'] = [{ ...sess('u1', '2026-11-02', [100]), completedAt: undefined }, sess('u2', '2026-11-03', []), sess('u3', '2026-11-04', [100])]
    derivedBy['acct-b'] = [{ day: '2026-11-04', readinessScore: 90, readinessSource: 'generic-derived', modelVersions: { readiness: READINESS_MODEL_VERSION }, readinessContributors: null }]
    const body = await (await GET(req())).json()
    expect(body.sessions.map((s: { date: string }) => s.date)).toEqual(['2026-11-04'])
    expect(body.sessions[0].readiness).toBeNull()
  })

  it('reads the set heart-rate rows with a bound', async () => {
    await GET(req())
    expect(seen.limit).toBe(20_000)
  })

  it('refuses a parameter it does not know', async () => {
    const res = await GET(req('?userId=acct-b'))
    expect(res.status).toBe(400)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })
})
