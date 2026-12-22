/**
 * #4767 `GET /api/trials/session-time`. Made-up accounts and numbers only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const TZ = 'Australia/Brisbane'
const MIN = 60_000
type Set = { id: string; exerciseLogId: string; setNumber: number; weightKg: number; reps: number; useFor1rm: boolean; setTimeSec: number; restTimeSec: number; plannedRestSec?: number }
type Ws = { id: string; userId: string; sessionName: string; startedAt: Date; completedAt?: Date; exercises: { id: string; workoutSessionId: string; exerciseName: string; muscleGroups: string[]; loggedAt: Date; interExerciseRestSec?: number; styleId?: string; sets: Set[] }[]; isEarlyDeload: boolean; wasOverride: boolean }
const sessionsBy: Record<string, Ws[]> = {}
const seen: { from?: Date; user?: string } = {}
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
    getWorkoutSessionsFrom: async (u: string, from: Date) => {
      if (repoThrows) throw new Error('db down')
      seen.user = u
      seen.from = from
      return sessionsBy[u] ?? []
    },
    listProgressionStyles: async () => [],
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

import { GET } from '@/app/api/trials/session-time/route'

const req = (qs = '') => new Request(`http://localhost/api/trials/session-time${qs}`)
let n = 0
const ws = (user: string, startedAt: string, minutes = 60): Ws => {
  const id = `w${++n}`
  return {
    id, userId: user, sessionName: 'Made-up day', startedAt: new Date(startedAt), completedAt: new Date(new Date(startedAt).getTime() + minutes * MIN),
    isEarlyDeload: false, wasOverride: false,
    exercises: [{
      id: `e${n}`, workoutSessionId: id, exerciseName: 'Squat', muscleGroups: [], loggedAt: new Date(startedAt), interExerciseRestSec: 90,
      sets: [1, 2, 3].map((i) => ({ id: `s${n}-${i}`, exerciseLogId: `e${n}`, setNumber: i, weightKg: 100, reps: 5, useFor1rm: true, setTimeSec: 40, restTimeSec: 120, plannedRestSec: 150 })),
    }],
  }
}

describe('GET /api/trials/session-time', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-14T02:00:00Z'))
    sessionUser = { id: 'acct-a', timezone: TZ }
    allowed = true
    authThrows = false
    limitThrows = false
    repoThrows = false
    for (const k of Object.keys(sessionsBy)) delete sessionsBy[k]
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
    const bad = await GET(req('?sessions=x'))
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

  it('bounds sessions to 1 to 30, refuses a parameter it does not know, and reads a bounded window', async () => {
    for (const bad of ['0', '31', '1.5', '-1']) expect((await GET(req(`?sessions=${bad}`))).status).toBe(400)
    expect((await GET(req('?sessions=30'))).status).toBe(200)
    const unknown = await GET(req('?userId=acct-b'))
    expect(unknown.status).toBe(400)
    expect(unknown.headers.get('Cache-Control')).toBe('private, no-store')
    await GET(req())
    // 02:00Z on 2026-12-14 is noon there; 365 days back is 2025-12-14, from that local midnight (2025-12-13T14:00Z).
    expect(seen.from?.toISOString()).toBe('2025-12-13T14:00:00.000Z')
  })

  it('answers the rolled-up sessions and lifts of the session’s own account, and no set rows', async () => {
    sessionsBy['acct-a'] = [ws('acct-a', '2026-12-01T00:00:00Z'), ws('acct-a', '2026-12-02T00:00:00Z')]
    sessionsBy['acct-b'] = [ws('acct-b', '2026-12-03T00:00:00Z')]
    const body = await (await GET(req())).json()
    expect(seen.user).toBe('acct-a')
    expect(body.sessions.map((s: { date: string }) => s.date)).toEqual(['2026-12-02', '2026-12-01'])
    expect(body.sessions[0]).toEqual({ date: '2026-12-02', startedAt: '2026-12-02T00:00:00.000Z', totalMin: 60, loadMin: 2, restMin: 6, betweenMin: 1.5, otherMin: 50.5 })
    expect(body.lifts).toEqual([{ exerciseName: 'Squat', restSets: 6, medianRestSec: 120, plannedSets: 6, medianPlannedSec: 150 }])
    expect([body.considered, body.runaway]).toEqual([2, 0])
    expect(JSON.stringify(body)).not.toMatch(/setNumber|weightKg|workoutSessionId|userId/)
  })

  it('returns an empty rollup for no sessions', async () => {
    const body = await (await GET(req())).json()
    expect(body).toEqual({ sessions: [], lifts: [], considered: 0, runaway: 0 })
  })
})
