import { it, expect, vi } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'

// #4516 — the digest does not quote a budget from a balance that lost a read.
const TODAY = todayInTz('Australia/Brisbane')
let failRead: string | null = null

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u-4516', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
// Logged food is 1,800; a counted plan-meal estimate of 600 makes the day's intake 2,400. A balance that
// lost its food or estimate read answers with what it could still see.
let logged = 1800
vi.mock('@/lib/health/energy-balance-service', async orig => ({
  ...(await orig<typeof import('@/lib/health/energy-balance-service')>()),
  computeEnergyBalance: async (_r: unknown, _u: string, _t: string, _d: string, onReadFailure?: (read: string) => void) => {
    if (failRead) onReadFailure?.(failRead)
    const estimatedKcal = failRead === 'meal estimates' ? 0 : 600
    const loggedKcal = failRead === 'food' ? 0 : logged
    return { balance: { budgetKcal: failRead ? 1500 : 2400, intakeKcal: loggedKcal + estimatedKcal, estimatedKcal } }
  },
}))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    getDaySessionSummaries: async () => [],
    listRecentPersonalRecords: async () => [],
    getActiveProgram: async () => null,
    listFoodLogs: async () => logged > 0 ? [{ id: '1', date: TODAY, calories: logged, proteinG: 90, carbsG: 150, fatG: 60 }] : [],
    listPlanMealAnswers: async () => [{ answer: 'estimated' }],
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

it('keeps the true eaten figure, estimates included, when the lost read cannot touch intake', async () => {
  for (const read of ['heart rate', 'movement', 'body fat', 'check-ins', 'resting rate', 'activity']) {
    failRead = read
    const text = await digestOf()
    expect(text, read).toContain('2,400 kcal')
    expect(text, read).not.toContain('budget')
    expect(text, read).not.toContain('1,800')
  }
})

it('falls back to the logged total, with no budget, when the food or estimate read was lost', async () => {
  for (const read of ['food', 'meal estimates']) {
    failRead = read
    const text = await digestOf()
    expect(text, read).toContain('1,800 kcal')
    expect(text, read).not.toContain('budget')
  }
})

it('a day holding only an estimate keeps its nutrition line when another read was lost', async () => {
  logged = 0
  try {
    failRead = 'heart rate'
    const text = await digestOf()
    expect(text).toContain('600 kcal')
    expect(text).not.toContain('budget')
  } finally { logged = 1800 }
})
