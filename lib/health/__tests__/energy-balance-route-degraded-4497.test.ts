// #4497. The energy-balance route names the reads that failed (`degraded`), only when one did, and the
// Coach's "could not read" and the route's `degraded` are the same fact. Made-up user and numbers; every
// read is a stub, no database and no model.
import { describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { WorkoutRepository } from '@/lib/data/repository'

vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))
const DAY = '2026-12-09'
let repo: WorkoutRepository
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u1', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/data', () => ({ getRepository: async () => repo, getRepositoryAsync: async () => repo }))

// Which repository read each named failure comes from.
const READS: Record<string, string> = {
  'body metrics': 'listBodyMetrics',
  food: 'listFoodLogsSummary',
  activity: 'listActivityLogs',
  workouts: 'getWorkoutSessionsFrom',
  targets: 'getNutritionTargets',
  goals: 'getUserGoals',
  profile: 'getUserById',
  'check-ins': 'listDayCheckins',
  'body fat': 'getBodyFatCalibration',
  'resting rate': 'getLatestMeasuredRmr',
  'heart rate': 'getAvgBpmBySession',
  'logging completeness': 'listMealLoggingCompleteness',
  'meal estimates': 'listMealLoggingStatuses',
  movement: 'getSourceActivitySessions',
}
const answers: Record<string, unknown> = {
  listBodyMetrics: [{ date: '2026-12-01', weightKg: 80, steps: 4000 }, { date: '2026-12-08', weightKg: 79.8, steps: 5000 }],
  listFoodLogsSummary: [{ date: DAY, calories: 500 }],
  getUserById: { heightCm: 180, dateOfBirth: '1990-01-01', sex: 'male', fitnessGoal: 'maintain' },
  getAvgBpmBySession: new Map(),
  // #4532. One plan lunch answered "estimated" at 600 kcal (an answer row; the tracking read is empty), so
  // the estimate read is one the day's intake depends on, and losing it is visible in the figures.
  listPlanMealAnswers: [{ planMealId: 'pm1', answer: 'estimated', estCalories: 600 }],
  getActiveMealPlan: { variants: [{ meals: [{ id: 'pm1', mealTypeId: 'lunch', suggestedTime: null }] }] },
  listMealTypes: [{ id: 'lunch', timeStartHour: 11, timeEndHour: 15 }],
}
const makeRepo = (fails: string[]) => new Proxy({}, {
  get: (_t, method: string) => method === 'then' ? undefined : async () => {
    if (fails.includes(method)) throw new Error(`${method} is down`)
    return method in answers ? answers[method] : ['getNutritionTargets', 'getUserGoals', 'getBodyFatCalibration', 'getLatestMeasuredRmr'].includes(method) ? null : []
  },
}) as unknown as WorkoutRepository

const get = async () => {
  const { GET } = await import('@/app/api/nutrition/energy-balance/route')
  const res = await GET(new NextRequest(`http://localhost/api/nutrition/energy-balance?date=${DAY}`))
  return { res, text: await res.text() }
}

describe('GET /api/nutrition/energy-balance degraded', () => {
  it('with nothing failing the answer is the service result, byte for byte, with no degraded field', async () => {
    repo = makeRepo([])
    const { computeEnergyBalance } = await import('@/lib/health/energy-balance-service')
    const direct = await computeEnergyBalance(makeRepo([]), 'u1', 'Australia/Brisbane', DAY)
    const { res, text } = await get()
    expect(text).toBe(JSON.stringify(direct))
    expect(text).not.toContain('degraded')
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  for (const [name, method] of Object.entries(READS)) {
    it(`names "${name}" when that read fails, keeps the figures, and stays private, no-store`, async () => {
      const { computeEnergyBalance } = await import('@/lib/health/energy-balance-service')
      const direct = await computeEnergyBalance(makeRepo([method]), 'u1', 'Australia/Brisbane', DAY)
      repo = makeRepo([method])
      const { res, text } = await get()
      expect(JSON.parse(text)).toEqual({ ...JSON.parse(JSON.stringify(direct)), degraded: [name] })
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    })
  }

  // #4516, #4532. The digest keeps "eaten" when a read outside INTAKE_READS was lost, so that list has to be
  // exactly the reads intake is built from. The day holds 500 kcal logged and a counted estimate of 600:
  // every read outside the list leaves both figures as they were, and each read in it takes its own half.
  it('only the reads named in INTAKE_READS can change the day\'s intake', async () => {
    const { computeEnergyBalance, INTAKE_READS } = await import('@/lib/health/energy-balance-service')
    const healthy = await computeEnergyBalance(makeRepo([]), 'u1', 'Australia/Brisbane', DAY)
    expect(healthy.balance?.intakeKcal).toBe(1100)
    expect(healthy.balance?.estimatedKcal).toBe(600)
    for (const name of INTAKE_READS) expect(Object.keys(READS), name).toContain(name)
    // These two leave no balance at all (no weight, no profile): nothing to compare, and the digest reads
    // the estimates on its own instead (#4532).
    const noBalance = ['body metrics', 'profile']
    for (const [name, method] of Object.entries(READS)) {
      const told: string[] = []
      const lost = await computeEnergyBalance(makeRepo([method]), 'u1', 'Australia/Brisbane', DAY, read => { told.push(read) })
      expect(told, name).toEqual([name])
      if (noBalance.includes(name)) {
        expect(lost.balance, name).toBeNull()
        continue
      }
      if (INTAKE_READS.includes(name)) continue
      expect(lost.balance?.intakeKcal, name).toBe(1100)
      expect(lost.balance?.estimatedKcal, name).toBe(600)
    }
    // The reads in the list do change it, each by its own half.
    const noFood = await computeEnergyBalance(makeRepo(['listFoodLogsSummary']), 'u1', 'Australia/Brisbane', DAY)
    expect(noFood.balance?.intakeKcal).toBe(600)
    expect(noFood.balance?.estimatedKcal).toBe(600)
    for (const method of ['listMealLoggingStatuses', 'listPlanMealAnswers', 'getActiveMealPlan']) {
      const noEstimates = await computeEnergyBalance(makeRepo([method]), 'u1', 'Australia/Brisbane', DAY)
      expect(noEstimates.balance?.estimatedKcal, method).toBe(0)
      expect(noEstimates.balance?.intakeKcal, method).toBe(500)
    }
  })

  it('names every failed read once, in a stable order', async () => {
    repo = makeRepo(['listFoodLogsSummary', 'getUserById', 'listBodyMetrics'])
    const { text } = await get()
    expect(JSON.parse(text).degraded).toEqual(['body metrics', 'food', 'profile'])
  })

  it('says the same as the Coach: it could not read exactly when the route says degraded', async () => {
    const { buildChatTools } = await import('@/lib/ai-chat/tools')
    for (const fails of [[], ...Object.values(READS).map(m => [m])]) {
      repo = makeRepo(fails)
      const { text } = await get()
      const t = buildChatTools(repo, 'u1', 'Australia/Brisbane', DAY) as unknown as Record<string, { execute: (i: unknown, o: unknown) => Promise<Record<string, unknown>> }>
      const coach = await t.getEnergyBalance.execute({ date: null }, { toolCallId: 'x', messages: [] })
      expect(Boolean(coach.error), fails.join()).toBe(fails.length > 0)
      expect('degraded' in JSON.parse(text), fails.join()).toBe(fails.length > 0)
    }
  })
})
