// #4547. The smaller routes that answered an empty value for a lost read now name it (`degraded`), only
// when one failed, or refuse where an action would be offered from the lost read (a duplicate walk).
// Made-up account and numbers; every read is a stub.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { expectPhoneReadsMarked, phoneParse } from '@/lib/__tests__/helpers/phone-schemas'

vi.mock('@/auth', () => ({
  auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000004547', timezone: 'Australia/Brisbane' } }),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

let failing = new Set<string>()
const runLog = { id: 'l1', date: '2026-12-08', activityType: 'run', distanceKm: 5, avgPaceSecPerKm: 330, avgHr: 150, durationMin: 27, bestEfforts: { '1k': 300 } }
const walkLog = { id: 'w1', date: '2026-12-08', activityType: 'walk', distanceKm: 3, segments: [{ kind: 'fast', durationSec: 120, avgHr: 130 }] }
const rows: Record<string, () => unknown> = {
  listActivityLogs: () => [runLog, walkLog],
  getPrescribedRuns: () => [{ activityLogId: 'l1', runType: 'easy', status: 'completed', completedAt: new Date('2026-12-08T01:00:00Z') }],
  getDayLog: () => [],
  getOuraDaily: () => [],
  getOuraCloudSwitchDay: () => null,
  getOuraDailySummary: () => [],
  getDaySessionSummaries: () => [],
  getSourceActivitySessions: () => [],
  getPerMinuteMovementSeries: () => [],
  getOuraDaytimeSignals: () => ({ met: [] }),
  listSleepSessions: () => [],
  getDerivedScoresForDay: () => null,
  getHrForWindow: () => [],
  listBodyMetrics: () => [],
  getBodyFatCalibration: () => null,
  getWorkoutSessionsFrom: () => [],
}
vi.mock('@/lib/data', () => {
  const repo = async () => new Proxy({}, {
    get: (_t, method: string) => method === 'then' ? undefined : async () => {
      if (failing.has(method)) throw new Error(`${method} is down`)
      return method in rows ? rows[method]() : []
    },
  })
  return { getRepository: repo, getRepositoryAsync: repo }
})

beforeEach(() => { failing = new Set(); vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T02:00:00Z') }) })

const json = async (res: Response) => ({ res, body: await res.json() as Record<string, unknown> })

describe('running-bests, run-type-stats, segment-stats (#4547)', () => {
  const cases: [string, () => Promise<Response>, string[], string[]][] = [
    ['running-bests', async () => (await import('@/app/api/running-bests/route')).GET(), ['listActivityLogs'], ['runs']],
    ['segment-stats', async () => (await import('@/app/api/guided-walk/segment-stats/route')).GET(), ['listActivityLogs'], ['walks']],
  ]
  for (const [label, call, methods, names] of cases) {
    it(`${label}: healthy has no degraded key and is no-store`, async () => {
      const { res, body } = await json(await call())
      expect('degraded' in body).toBe(false)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    })
    for (const [i, method] of methods.entries()) {
      it(`${label}: ${method} failing once names "${names[i]}" and keeps the rest`, async () => {
        const healthy = (await json(await call())).body
        failing = new Set([method])
        const { res, body } = await json(await call())
        expect(res.status).toBe(200)
        expect(body.degraded).toEqual([names[i]])
        expect(Object.keys(body).filter(k => k !== 'degraded').sort()).toEqual(Object.keys(healthy).sort())
      })
    }
    it(`${label}: no runs or walks at all is not a lost read`, async () => {
      const saved = rows.listActivityLogs
      rows.listActivityLogs = () => []
      try { expect('degraded' in (await json(await call())).body).toBe(false) } finally { rows.listActivityLogs = saved }
    })
  }
})

describe('run-type-stats (#4547)', () => {
  const call = async () => (await import('@/app/api/running-plan/run-type-stats/route')).GET()
  it('healthy: a record of stats, no degraded key', async () => {
    const { res, body } = await json(await call())
    expect(res.status).toBe(200)
    expect('degraded' in body).toBe(false)
  })
  for (const method of ['getPrescribedRuns', 'listActivityLogs']) {
    it(`${method} failing once is a retryable 503, never a marked 200`, async () => {
      failing = new Set([method])
      const res = await call()
      expect(res.status).toBe(503)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(res.headers.get('Retry-After')).toBe('5')
    })
  }
})

describe('activity-detection/walks (#4547)', () => {
  const call = async () => (await import('@/app/api/activity-detection/walks/route')).GET(new NextRequest('http://localhost/api/activity-detection/walks?date=2026-12-10'))
  it('healthy: answers the day', async () => {
    const { res, body } = await json(await call())
    expect(res.status).toBe(200)
    expect(body.walks).toEqual([])
  })
  it('the source-workout read failing is refused, not answered with walks it would offer twice', async () => {
    failing = new Set(['getSourceActivitySessions'])
    const { res, body } = await json(await call())
    expect(res.status).toBe(503)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(body).toEqual({ error: 'Could not read walks. Try again in a moment.', busy: true })
  })
})

describe('day-log (#4547)', () => {
  const call = async () => (await import('@/app/api/day-log/route')).GET(new NextRequest('http://localhost/api/day-log?date=2026-12-09'))
  it('healthy: no degraded key', async () => {
    const { res, body } = await json(await call())
    expect(res.status).toBe(200)
    expect('degraded' in body).toBe(false)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })
  for (const [method, name] of [['listSleepSessions', 'sleep'], ['getDerivedScoresForDay', 'scores'], ['getHrForWindow', 'heart rate trace']] as const) {
    it(`names "${name}" when ${method} fails once and keeps the rest`, async () => {
      const healthy = (await json(await call())).body
      failing = new Set([method])
      const { res, body } = await json(await call())
      expect(res.status).toBe(200)
      expect(body.degraded).toEqual([name])
      expect(Object.keys(body).filter(k => k !== 'degraded').sort()).toEqual(Object.keys(healthy).sort())
    })
  }
})

describe('day-log body metrics and live activity score (#4547)', () => {
  const on = async (date: string) => json(await (await import('@/app/api/day-log/route')).GET(new NextRequest(`http://localhost/api/day-log?date=${date}`)))
  it('names "body metrics" when the day\'s body-metrics read fails, and keeps the rest', async () => {
    const healthy = (await on('2026-12-09')).body
    failing = new Set(['listBodyMetrics'])
    const { res, body } = await on('2026-12-09')
    expect(res.status).toBe(200)
    expect(body.degraded).toEqual(['body metrics'])
    expect(Object.keys(body).filter(k => k !== 'degraded').sort()).toEqual(Object.keys(healthy).sort())
  })
  it('names "activity score" when today\'s live score cannot be worked out, and nothing else', async () => {
    expect('degraded' in (await on('2026-12-10')).body).toBe(false)
    failing = new Set(['getActiveProgram']) // an unguarded read inside the live score
    const { res, body } = await on('2026-12-10')
    expect(res.status).toBe(200)
    expect(body.degraded).toEqual(['activity score'])
  })
})

describe('weekly-digest (#4547)', () => {
  const call = async () => (await import('@/app/api/weekly-digest/route')).GET()
  it('healthy: no degraded key; lost wear and switch-day reads are named', async () => {
    expect('degraded' in (await json(await call())).body).toBe(false)
    failing = new Set(['getOuraDaily'])
    expect((await json(await call())).body.degraded).toEqual(['wear'])
    failing = new Set(['getOuraDaily', 'getOuraCloudSwitchDay'])
    expect((await json(await call())).body.degraded).toEqual(['switch day', 'wear'])
  })
})

// The installed phone parses each answer with its own schema (`lib/__tests__/helpers/phone-schemas.ts`
// names where each comes from). A lost read must never turn an answer the phone reads into one it throws on.
describe('the phone reads these answers (#4547)', () => {
  const routes = [
    ['running-bests', async () => (await import('@/app/api/running-bests/route')).GET(), ['listActivityLogs']],
    ['segment-stats', async () => (await import('@/app/api/guided-walk/segment-stats/route')).GET(), ['listActivityLogs']],
    ['day-log', async () => (await import('@/app/api/day-log/route')).GET(new NextRequest('http://localhost/api/day-log?date=2026-12-09')), ['listSleepSessions', 'getDerivedScoresForDay', 'getHrForWindow']],
    ['weekly-digest', async () => (await import('@/app/api/weekly-digest/route')).GET(), ['getOuraDaily', 'getOuraCloudSwitchDay']],
  ] as const
  for (const [route, call, methods] of routes) {
    for (const set of [...methods.map(m => [m]), [...methods]]) {
      it(`${route}: ${set.length > 1 ? 'every read' : set[0]} lost: read as the healthy answer is`, async () => {
        const healthy = (await json(await call())).body
        failing = new Set(set)
        const { res, body } = await json(await call())
        expect(res.status).toBe(200)
        await expectPhoneReadsMarked(route, healthy, body)
      })
    }
  }
  it('running-bests: the healthy stub is a valid phone answer', async () => {
    const body = (await json(await (await import('@/app/api/running-bests/route')).GET())).body
    expect(await expectPhoneReadsMarked('running-bests', body, body)).toBe(true)
  })

  // run-type-stats answers a record of objects: every answer it can give is either parsed by the phone
  // or is a non-200 the phone's client never parses.
  it('run-type-stats: the healthy answer parses; a lost read is a 503 the phone does not parse', async () => {
    const call = async () => (await import('@/app/api/running-plan/run-type-stats/route')).GET()
    const ok = await call()
    expect(ok.status).toBe(200)
    await expect(phoneParse('run-type-stats', await ok.json())).resolves.toBeDefined()
    for (const set of [['getPrescribedRuns'], ['listActivityLogs'], ['getPrescribedRuns', 'listActivityLogs']]) {
      failing = new Set(set)
      const res = await call()
      expect(res.status).toBe(503)
      expect(res.ok).toBe(false)
    }
    failing = new Set()
    // The record the route used to risk: a `degraded` list is not a stats object, and the phone's parse rejects it.
    await expect(phoneParse('run-type-stats', { easy: { count: 1 }, degraded: ['runs'] })).rejects.toThrow()
  })
})
