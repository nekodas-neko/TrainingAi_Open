// #4547. The treadmill-steps read behind a day's step count names its failure on every route that
// shows steps from it, and the Coach's recovery tool says it could not read them instead of sending a
// lower figure. Made-up account and numbers; every read is a stub, no database and no model.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { expectPhoneReadsMarked, type PhoneRoute } from '@/lib/__tests__/helpers/phone-schemas'

const today = '2026-12-10'
vi.mock('@/auth', () => ({
  auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000004547', timezone: 'Australia/Brisbane' } }),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

let failing = new Set<string>()
let logs: unknown[] = [{ id: 'a1', date: today, activityType: 'treadmill', durationMin: 40, steps: 6000, source: 'manual' }]
const rows: Record<string, () => unknown> = {
  listBodyMetrics: () => [{ date: today, steps: 4000, weightKg: 80 }],
  listActivityLogs: () => logs,
  getUserGoals: () => ({ stepsGoal: 10000, stepsGoalType: 'daily' }),
  getDayCheckin: () => ({ physicalTiredness: 3, soreMuscles: [] }),
  getUserById: () => ({ id: 'u', heightCm: 180, sex: 'male', dateOfBirth: '1990-01-01', activityLevel: 'moderate' }),
}
vi.mock('@/lib/data', () => ({
  getRepository: async () => new Proxy({}, {
    get: (_t, method: string) => method === 'then' ? undefined : async () => {
      if (failing.has(method)) throw new Error(`${method} is down`)
      return method in rows ? rows[method]() : []
    },
  }),
}))

beforeEach(() => { failing = new Set(['x']); failing.clear(); vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T02:00:00Z') }) })

const dayWindow = async () => (await import('@/app/api/day-review/week-window/route')).GET(new Request(`http://localhost/api/day-review/week-window?date=${today}`))
const monthWindow = async () => (await import('@/app/api/weekly-review/month-window/route')).GET(new Request('http://localhost/api/weekly-review/month-window?weekStart=2026-12-07'))
const healthTrends = async () => (await import('@/app/api/health/trends/route')).GET()

type Steps = (b: Record<string, { steps: number }[]>) => number
const windows: [string, () => Promise<Response>, Steps][] = [
  ['day-review/week-window', dayWindow, (b: Record<string, { steps: number }[]>) => b.days.at(-1)!.steps],
  ['weekly-review/month-window', monthWindow, (b: Record<string, { steps: number }[]>) => b.weeks.at(-1)!.steps],
  ['health/trends', healthTrends, (b: Record<string, { steps: number }[]>) => b.trends.at(-1)!.steps],
]
for (const [label, call, stepsOf] of windows) {
  describe(`${label} treadmill steps (#4547)`, () => {
    it('healthy: treadmill steps are counted and there is no degraded key', async () => {
      const res = await call()
      const body = await res.json()
      expect(res.headers.get('Cache-Control')).toMatch(/no-store/)
      expect('degraded' in body).toBe(false)
      expect(stepsOf(body)).toBeGreaterThanOrEqual(10000)
    })
    it('names "treadmill steps" when the activity-log read fails once, rest of the answer kept', async () => {
      const healthy = await (await call()).json()
      failing = new Set(['listActivityLogs'])
      const res = await call()
      const body = await res.json()
      expect(res.status).toBe(200)
      expect(body.degraded).toEqual(['treadmill steps'])
      expect(stepsOf(body)).toBeLessThan(stepsOf(healthy))
      const { degraded: _d, ...rest } = body
      expect(Object.keys(rest)).toEqual(Object.keys(healthy))
    })
    it('the phone reads the marked answer as it reads the healthy one', async () => {
      const route = ({ 'day-review/week-window': 'week-window', 'weekly-review/month-window': 'month-window', 'health/trends': 'health-trends' } as Record<string, PhoneRoute>)[label]
      const healthy = await (await call()).json()
      failing = new Set(['listActivityLogs'])
      const marked = await (await call()).json()
      expect(marked.degraded).toBeDefined()
      expect(await expectPhoneReadsMarked(route, healthy, marked)).toBe(true)
    })
    it('no treadmill sessions is not a lost read', async () => {
      logs = []
      try { expect('degraded' in (await (await call()).json())).toBe(false) } finally {
        logs = [{ id: 'a1', date: today, activityType: 'treadmill', durationMin: 40, steps: 6000, source: 'manual' }]
      }
    })
  })
}

describe('health/trends food log (#4547)', () => {
  it('names "food log" with the protein fallback when that read fails', async () => {
    failing = new Set(['listFoodLogsSummary'])
    expect((await (await healthTrends()).json()).degraded).toEqual(['food log'])
  })
})

describe('daily-digest treadmill steps (#4547)', () => {
  const digest = async () => (await import('@/app/api/daily-digest/route')).POST(new Request('http://localhost/api/daily-digest', { method: 'POST' }))
  it('names "treadmill steps" when the read fails and the step line is asked for; none when healthy', async () => {
    const healthy = await (await digest()).json()
    expect('degraded' in healthy).toBe(false)
    failing = new Set(['listActivityLogs'])
    const body = await (await digest()).json()
    expect(body.degraded).toEqual(['treadmill steps'])
    expect(body.date).toBe(healthy.date)
    // EndOfDaySheet parses `{ digest, date }` with a non-strict object: the extra key is ignored.
    expect(await expectPhoneReadsMarked('daily-digest', healthy, body)).toBe(true)
  })
})

describe('the Coach recovery tool (#4547)', () => {
  const run = async () => {
    const { buildChatTools } = await import('@/lib/ai-chat/tools')
    const { getRepository } = await import('@/lib/data')
    const tools = buildChatTools(await getRepository() as never, 'u1', 'Australia/Brisbane', today)
    return await tools.getRecoveryData.execute!({ fromDate: today, toDate: today }, { toolCallId: 't', messages: [] }) as { bodyMetrics: { steps: number | null }[]; note?: string }
  }
  it('healthy: steps include the treadmill and there is no note', async () => {
    const out = await run()
    expect(out.bodyMetrics[0].steps).toBe(10000)
    expect(out).not.toHaveProperty('note') // no key at all, not a key holding undefined
  })
  it('lost read: steps are left out (null), not sent lower, and the note says it could not read them', async () => {
    failing = new Set(['listActivityLogs'])
    const out = await run()
    expect(out.bodyMetrics[0].steps).toBeNull()
    expect(out.note).toMatch(/Could not read the treadmill/)
  })
})
