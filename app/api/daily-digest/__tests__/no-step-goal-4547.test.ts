import { it, expect, vi, beforeEach } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'

// #4547. The digest reads the day's treadmill steps only when a step goal makes the steps line appear.
// A person with no step goal never makes that read, so it cannot be a lost one: no `degraded` key.
// With a goal, a failed read is named. Made-up numbers.
const TODAY = todayInTz('Australia/Brisbane')
let stepsGoal: number | null = null
let activityReads = 0

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u-4547-digest', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
// The balance has its own reads of the activity logs; it is stood in for so the count below is the
// steps read alone.
vi.mock('@/lib/health/energy-balance-service', async orig => ({
  ...(await orig<typeof import('@/lib/health/energy-balance-service')>()),
  computeEnergyBalance: async () => ({ balance: { budgetKcal: 2400, intakeKcal: 1800, estimatedKcal: 0 } }),
}))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    getDaySessionSummaries: async () => [],
    listRecentPersonalRecords: async () => [],
    getActiveProgram: async () => null,
    listFoodLogs: async () => [{ id: '1', date: TODAY, calories: 1800, proteinG: 90, carbsG: 150, fatG: 60 }],
    listPlanMealAnswers: async () => [],
    getNutritionTargets: async () => null,
    getDayCheckin: async () => null,
    getUserGoals: async () => ({ stepsGoal, stepsGoalType: 'daily' }),
    listBodyMetrics: async () => [{ date: TODAY, steps: 5000 }],
    listExerciseLibrary: async () => [],
    listExerciseNameTypes: async () => [],
    listFoodLogsSummary: async () => [],
    listActivityLogs: async () => { activityReads++; throw new Error('activity logs are down') },
  }),
}))

beforeEach(() => { activityReads = 0 })
const answer = async () => {
  const { POST } = await import('../route')
  const res = await POST(new Request('http://localhost/api/daily-digest', { method: 'POST' }))
  return await res.json() as { digest: string | null; degraded?: string[] }
}

it('a person with no step goal gets no degraded key, and the activity read is never made', async () => {
  stepsGoal = null
  const body = await answer()
  expect(body.digest).toBeTruthy()
  expect(body).not.toHaveProperty('degraded')
  expect(activityReads).toBe(0)
})

it('with a step goal, a failed treadmill read is named', async () => {
  stepsGoal = 10000
  const body = await answer()
  expect(activityReads).toBe(1)
  expect(body.degraded).toEqual(['treadmill steps'])
})
