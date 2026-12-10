import { it, expect, vi } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'

// #4516 — the digest does not quote a budget from a balance that lost a read.
const TODAY = todayInTz('Australia/Brisbane')
let failRead: string | null = null

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u-4516', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/health/energy-balance-service', () => ({
  computeEnergyBalance: async (_r: unknown, _u: string, _t: string, _d: string, onReadFailure?: (read: string) => void) => {
    if (failRead) onReadFailure?.(failRead)
    return { balance: { budgetKcal: failRead ? 1500 : 2400, intakeKcal: 1800 } }
  },
}))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    getDaySessionSummaries: async () => [],
    listRecentPersonalRecords: async () => [],
    getActiveProgram: async () => null,
    listFoodLogs: async () => [{ id: '1', date: TODAY, calories: 1800, proteinG: 90, carbsG: 150, fatG: 60 }],
    getNutritionTargets: async () => null,
    getDayCheckin: async () => null,
    getUserGoals: async () => ({ stepsGoal: null, stepsGoalType: 'daily' }),
    listBodyMetrics: async () => [],
    listExerciseLibrary: async () => [],
    listExerciseNameTypes: async () => [],
    listFoodLogsSummary: async () => [],
  }),
}))

const digestOf = async () => {
  const { POST } = await import('../route')
  const res = await POST(new Request('http://localhost/api/daily-digest', { method: 'POST' }))
  return (await res.json() as { digest: string | null }).digest
}

it('leaves the budget off when the balance lost a read, and quotes it when healthy', async () => {
  failRead = 'activity'
  const lost = await digestOf()
  expect(lost).not.toContain('1,500')
  expect(lost).not.toContain('budget')
  failRead = null
  expect(await digestOf()).toContain('2,400 kcal budget')
})
