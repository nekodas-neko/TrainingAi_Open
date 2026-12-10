// #4532. When the balance has no weight or no profile (the read was lost, or it was never there) the
// digest used to show the logged food only. The day's counted estimates are read on their own and added,
// and the budget stays off. The balance, the estimate rules and the repository are the real ones; every
// read is a stub with made-up rows.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'

const TZ = 'Australia/Brisbane'
const TODAY = todayInTz(TZ)
// The rows are dated TODAY and the route works out "today" again: the clock is held at local midday so
// a run that crosses Brisbane's midnight reads the day it seeded.
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T12:00:00+10:00`) }) })
afterAll(() => { vi.useRealTimers() })
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u-4532', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))

// Failing reads, by repository method. `listBodyMetrics` fails only for the balance's wider window, the
// digest's own read of today stays up: the route must answer, not fail.
let failing = new Set<string>()
let estimate = 600
let logged = 1500
let planMealType: string | null = 'lunch'
const rows = () => ({
  getDaySessionSummaries: [], listRecentPersonalRecords: [], getActiveProgram: null,
  listFoodLogs: logged > 0 ? [{ id: 'f1', date: TODAY, calories: logged, proteinG: 90, carbsG: 150, fatG: 60, mealTypeId: 'dinner' }] : [],
  getNutritionTargets: null, getDayCheckin: null, getUserGoals: { stepsGoal: null, stepsGoalType: 'daily' },
  listExerciseNameTypes: [], listFoodLogsSummary: logged > 0 ? [{ date: TODAY, calories: logged }] : [],
  getUserById: { heightCm: 180, dateOfBirth: '1990-01-01', sex: 'male', fitnessGoal: 'maintain' },
  listPlanMealAnswers: estimate > 0 ? [{ planMealId: 'pm1', answer: 'estimated', estCalories: estimate }] : [],
  getActiveMealPlan: { variants: [{ meals: [{ id: 'pm1', mealTypeId: planMealType, suggestedTime: null }] }] },
  listMealTypes: [{ id: 'lunch', timeStartHour: 11, timeEndHour: 15 }, { id: 'dinner', timeStartHour: 17, timeEndHour: 22 }],
  listMealLoggingStatuses: [], getAvgBpmBySession: new Map(),
}) as Record<string, unknown>
const EMPTY_OR_NULL = new Set(['getBodyFatCalibration', 'getLatestMeasuredRmr'])

vi.mock('@/lib/data', () => ({
  getRepository: async () => new Proxy({}, {
    get: (_t, method: string) => method === 'then' ? undefined : async (...args: unknown[]) => {
      if (failing.has(method) && !(method === 'listBodyMetrics' && args[1] === args[2])) throw new Error(`${method} is down`)
      if (method === 'listBodyMetrics') {
        return args[1] === args[2] ? [] : [{ date: shift(TODAY, -3), weightKg: 80, steps: 4000 }, { date: shift(TODAY, -1), weightKg: 79.8, steps: 5000 }]
      }
      const r = rows()
      return method in r ? r[method] : EMPTY_OR_NULL.has(method) ? null : []
    },
  }),
}))
const shift = shiftDateStr

const digestOf = async () => {
  const { POST } = await import('../route')
  const res = await POST(new Request('http://localhost/api/daily-digest', { method: 'POST' }))
  expect(res.status).toBe(200)
  return (await res.json() as { digest: string | null }).digest
}

describe('the digest when the balance cannot read the body metrics or the profile (#4532)', () => {
  beforeEach(() => { failing = new Set(); estimate = 600; logged = 1500; planMealType = 'lunch' })

  it('healthy: logged food plus the counted estimate, against the budget', async () => {
    const text = await digestOf()
    expect(text).toContain('2,100 of your')
    expect(text).toContain('kcal budget')
  })

  for (const [what, method] of [['body-metrics', 'listBodyMetrics'], ['profile', 'getUserById']] as const) {
    it(`${what} read lost inside the balance: 2,100 kcal eaten, no budget`, async () => {
      failing = new Set([method])
      const text = await digestOf()
      expect(text).toContain('2,100 kcal')
      expect(text).not.toContain('budget')
      expect(text).not.toContain('1,500')
    })
  }

  it('a day holding only an estimate keeps its nutrition line when the balance is lost', async () => {
    logged = 0
    failing = new Set(['listBodyMetrics'])
    const text = await digestOf()
    expect(text).toContain('600 kcal')
    expect(text).not.toContain('budget')
  })

  it('an estimate whose meal already has food logged is not counted twice', async () => {
    planMealType = 'dinner' // the logged food above is a dinner
    failing = new Set(['listBodyMetrics'])
    const text = await digestOf()
    expect(text).toContain('1,500 kcal')
    expect(text).not.toContain('2,100')
  })

  it('the estimate read failing too leaves the logged total, as before', async () => {
    failing = new Set(['listBodyMetrics', 'listPlanMealAnswers'])
    const text = await digestOf()
    expect(text).toContain('1,500 kcal')
    expect(text).not.toContain('budget')
  })

  it('a day with no estimate is unchanged by the lost read', async () => {
    estimate = 0
    failing = new Set(['listBodyMetrics'])
    const text = await digestOf()
    expect(text).toContain('1,500 kcal')
    expect(text).not.toContain('budget')
  })
})
