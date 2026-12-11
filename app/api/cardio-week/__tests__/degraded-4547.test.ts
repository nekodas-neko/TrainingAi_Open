// #4547. The Activity week card and its trends name the reads they lost (`degraded`, sorted), only
// when one failed, and keep the rest of the answer. Made-up account and numbers; every read is a stub.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { expectPhoneReadsMarked } from '@/lib/__tests__/helpers/phone-schemas'

vi.mock('@/auth', () => ({
  auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000004547', timezone: 'Australia/Brisbane' } }),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

let failing = new Set<string>()
// Fail only the nth call (1-based) of a method, for a method the route calls twice.
let failNth: { method: string; n: number } | null = null
const calls = new Map<string, number>()
const today = '2026-12-10'
const rows: Record<string, unknown> = {
  listBodyMetrics: [{ date: today, steps: 4000, restingHr: 55 }],
  listActivityLogs: [{ id: 'a1', date: today, activityType: 'treadmill', durationMin: 40, steps: 6000, source: 'manual' }],
  getUserGoals: { stepsGoal: 12000 },
  getZoneMinutesRange: [{ day: today, seconds: [0, 2400, 2400, 0, 0] }],
  getUserById: { id: 'u', heightCm: 180, sex: 'male', dateOfBirth: '1990-01-01' },
}
vi.mock('@/lib/data', () => ({
  getRepository: async () => new Proxy({}, {
    get: (_t, method: string) => method === 'then' ? undefined : async () => {
      const nth = (calls.get(method) ?? 0) + 1
      calls.set(method, nth)
      if (failing.has(method) || (failNth?.method === method && failNth.n === nth)) throw new Error(`${method} is down`)
      return method in rows ? rows[method] : (method.startsWith('getObserved') ? { avg: null, max: null, isReliable: false } : method === 'getActiveRunningPlan' ? null : [])
    },
  }),
}))

beforeEach(() => { failing = new Set(); failNth = null; calls.clear(); vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T02:00:00Z') }) })

const week = async () => {
  const { GET } = await import('../route')
  const res = await GET()
  return { res, body: await res.json() as Record<string, unknown> }
}
const trends = async () => {
  const { GET } = await import('../../cardio-trends/route')
  const res = await GET()
  return { res, body: await res.json() as Record<string, unknown> }
}

describe('cardio-week degraded (#4547)', () => {
  it('with nothing failing the answer has no degraded key and is no-store', async () => {
    const { res, body } = await week()
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect('degraded' in body).toBe(false)
    expect((body.steps as { today: number }).today).toBe(10000)
  })

  const named: [string, string, string][] = [
    ['zone minutes', 'getZoneMinutesRange', 'zone minutes'],
    ['the profile', 'getUserById', 'profile'],
    ['the body metrics', 'listBodyMetrics', 'body metrics'],
    ['the running plan', 'getActiveRunningPlan', 'running plan'],
    ["today's workouts", 'getDayExerciseNames', "today's workouts"],
    ['the treadmill logs', 'listActivityLogs', 'treadmill steps'],
    ['the step goal', 'getUserGoals', 'goals'],
    ['sleep', 'listSleepSessions', 'sleep'],
  ]
  for (const [label, method, name] of named) {
    it(`names "${name}" when ${label} fails once and keeps the rest of the answer`, async () => {
      const healthy = (await week()).body
      failing = new Set([method])
      const { res, body } = await week()
      expect(res.status).toBe(200)
      expect(body.degraded).toEqual([name])
      expect(body.week).toEqual(healthy.week)
      expect(body.guideline).toEqual(healthy.guideline)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    })
  }

  // The route reads the observed heart rate twice (this week and the one before): each loss is named alone.
  // (call 1 is the profile's own read inside `resolveHrProfile`; calls 2 and 3 are the route's.)
  for (const n of [2, 3]) {
    it(`names "heart rate" when only the route's ${n === 2 ? 'first' : 'second'} observed heart-rate read fails`, async () => {
      const healthy = (await week()).body
      calls.clear()
      failNth = { method: 'getObservedHrProfile', n }
      const { res, body } = await week()
      expect(res.status).toBe(200)
      expect(body.degraded).toEqual(['observed heart rate'])
      expect(body.steps).toEqual(healthy.steps)
    })
  }

  it('names the probe case: steps and goal lower, zone minutes empty', async () => {
    failing = new Set(['listActivityLogs', 'getUserGoals', 'getZoneMinutesRange'])
    const { body } = await week()
    expect(body.degraded).toEqual(['goals', 'treadmill steps', 'zone minutes'])
  })

  it('a read that legitimately returns nothing is not named', async () => {
    rows.listActivityLogs = []
    rows.getUserGoals = null
    try {
      expect('degraded' in (await week()).body).toBe(false)
    } finally {
      rows.listActivityLogs = [{ id: 'a1', date: today, activityType: 'treadmill', durationMin: 40, steps: 6000, source: 'manual' }]
      rows.getUserGoals = { stepsGoal: 12000 }
    }
  })
})

describe('cardio-trends degraded (#4547)', () => {
  it('with nothing failing the answer has no degraded key', async () => {
    const { res, body } = await trends()
    expect('degraded' in body).toBe(false)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })
  for (const [method, name] of [['getZoneMinutesRange', 'zone minutes'], ['listActivityLogs', 'runs']] as const) {
    it(`names "${name}" when ${method} fails once and keeps the rest of the answer`, async () => {
      const healthy = (await trends()).body
      failing = new Set([method])
      const { res, body } = await trends()
      expect(res.status).toBe(200)
      expect(body.degraded).toEqual([name])
      expect(Object.keys(body).sort()).toEqual([...Object.keys(healthy), 'degraded'].sort())
    })
  }
})

// The installed phone parses these answers with its own schema (mobile/src/features/activities/data/models.ts):
// a marked answer must be read exactly as the healthy one, whichever reads were lost.
describe('the phone reads a marked answer (#4547)', () => {
  const weekMethods = ['getZoneMinutesRange', 'getUserById', 'listBodyMetrics', 'getActiveRunningPlan', 'getDayExerciseNames', 'listActivityLogs', 'getUserGoals', 'listSleepSessions']
  const cases = [
    ['cardio-week', week, weekMethods],
    ['cardio-trends', trends, ['getZoneMinutesRange', 'listActivityLogs']],
  ] as const
  for (const [route, call, methods] of cases) {
    it(`${route}: the healthy stub is a valid phone answer`, async () => {
      expect(await expectPhoneReadsMarked(route, (await call()).body, (await call()).body)).toBe(true)
    })
    for (const set of [...methods.map(m => [m]), [...methods]]) {
      it(`${route}: ${set.length > 1 ? 'every read' : set[0]} lost: the phone reads it as it reads the healthy one`, async () => {
        const healthy = (await call()).body
        failing = new Set(set)
        const marked = (await call()).body
        expect(marked.degraded).toBeDefined()
        await expectPhoneReadsMarked(route, healthy, marked)
      })
    }
  }
})
