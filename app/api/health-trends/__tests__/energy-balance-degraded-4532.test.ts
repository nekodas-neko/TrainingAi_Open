// #4532. The 90-day energy-balance view names the reads it lost (`degraded`, sorted), only when one
// failed, and keeps the rest of its answer. Every read is a stub with made-up rows; no database.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/auth', () => ({
  auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000004532', timezone: 'Australia/Brisbane' } })),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

let failing = new Set<string>()
const calls: Record<string, number> = {}
const rows = {
  listBodyMetrics: [
    { date: '2026-11-20', calories: 0, activeCalories: 500 },
    { date: '2026-11-21', calories: 0, activeCalories: 600 },
    { date: '2026-11-22', calories: 0, activeCalories: 400 },
  ],
  listFoodLogsSummary: [{ date: '2026-11-20', calories: 2000 }, { date: '2026-11-21', calories: 2500 }],
  getWorkoutSessionsFrom: [],
  listMealLoggingCompleteness: [{ date: '2026-11-20', complete: true, explicit: true, zeroIntake: false }],
  listMealLoggingStatusesRange: [],
  listPlanMealAnswersRange: [],
} as Record<string, unknown>
const evening = [{ logDate: '2026-11-21', foodLoggingCompletedAt: new Date('2026-11-21T10:00:00Z') }]

vi.mock('@/lib/data', () => ({
  getRepository: async () => new Proxy({}, {
    get: (_t, method: string) => method === 'then' ? undefined : async (...args: unknown[]) => {
      calls[method] = (calls[method] ?? 0) + 1
      if (failing.has(method)) throw new Error(`${method} is down`)
      if (method === 'listDayCheckins') return args[3] === 'evening' ? evening : []
      return rows[method] ?? []
    },
  }),
}))

const get = async () => {
  const { GET } = await import('../route')
  const res = await GET(new Request('http://localhost/api/health-trends?view=energy-balance'))
  return { res, text: await res.text() }
}

describe('energy-balance view degraded (#4532)', () => {
  beforeEach(() => { failing = new Set(); for (const k of Object.keys(calls)) delete calls[k] })

  it('with nothing failing the answer carries no degraded key', async () => {
    const { res, text } = await get()
    expect(res.status).toBe(200)
    expect(text).not.toContain('degraded')
    expect(Object.keys(JSON.parse(text))).toEqual(['view', 'insight', 'buckets', 'hasSufficientData'])
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  const named: [string, string[], string][] = [
    ['the evening check-ins read', ['listDayCheckins'], 'check-ins'],
    ['the completeness read', ['listMealLoggingCompleteness'], 'logging completeness'],
    ['the estimate answers read', ['listPlanMealAnswersRange'], 'meal estimates'],
    ['the estimate tracking read', ['listMealLoggingStatusesRange'], 'meal estimates'],
  ]
  for (const [label, methods, name] of named) {
    it(`names "${name}" when ${label} fails once, and keeps the rest of the answer`, async () => {
      const healthy = JSON.parse((await get()).text)
      failing = new Set(methods)
      const { res, text } = await get()
      expect(res.status).toBe(200)
      expect(JSON.parse(text)).toEqual({ ...healthy, degraded: [name] })
    })
  }

  it('names every failed read once, sorted, however many calls failed', async () => {
    failing = new Set(['listPlanMealAnswersRange', 'listMealLoggingStatusesRange', 'listMealLoggingCompleteness', 'listDayCheckins'])
    const { text } = await get()
    expect(JSON.parse(text).degraded).toEqual(['check-ins', 'logging completeness', 'meal estimates'])
  })

  it('a read the view cannot answer without is loud: the request fails rather than answering lower', async () => {
    for (const method of ['listBodyMetrics', 'listFoodLogsSummary', 'getWorkoutSessionsFrom']) {
      failing = new Set([method])
      await expect(get(), method).rejects.toThrow(`${method} is down`)
    }
  })

  it('other views carry no degraded key whatever they read', async () => {
    const { GET } = await import('../route')
    const res = await GET(new Request('http://localhost/api/health-trends?view=bedtime-sleep'))
    expect(await res.text()).not.toContain('degraded')
  })
})
