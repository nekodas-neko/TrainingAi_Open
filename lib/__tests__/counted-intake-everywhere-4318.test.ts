/**
 * #4318 — the ring and the energy balance count logged food PLUS the day's counted plan-meal
 * estimates. The Coach's `getNutritionDay`, the daily digest and the 7-day chart counted logged food
 * only, so one day read three different ways. Fixture: 600 kcal logged, 650 estimated, a 2,600 budget.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { todayInTz, shiftDateStr } from '@trainingai/shared/date-utils'

const USER_ID = '00000000-0000-4000-8000-000000004318'
const TZ = 'Australia/Brisbane'
const TODAY = todayInTz(TZ)
const YESTERDAY = shiftDateStr(TODAY, -1)

const estimate = { mealTypeId: 'm-dinner', kcal: 650 } as never
let balance: Record<string, unknown> | null
let foodLogs: unknown[]
let summary: unknown[]

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER_ID, timezone: TZ } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/health/energy-balance-service', async (orig) => ({
  ...(await orig<typeof import('@/lib/health/energy-balance-service')>()),
  computeEnergyBalance: async () => (balance ? { date: TODAY, balance, macroTargets: null } : Promise.reject(new Error('down'))),
  countedEstimatesForRange: async (_r: unknown, _u: string, dates: string[]) =>
    new Map(dates.map(d => [d, d === YESTERDAY ? [estimate] : []])),
}))
const repo = {
  listFoodLogs: async () => foodLogs,
  getNutritionTargets: async () => null,
  listFoodLogsSummary: async () => summary,
  listPlanMealAnswers: async () => [{ answer: 'estimated' }],
  getDaySessionSummaries: async () => [],
  listRecentPersonalRecords: async () => [],
  getActiveProgram: async () => null,
  getDayCheckin: async () => null,
  getUserGoals: async () => ({ stepsGoal: null, stepsGoalType: 'daily' }),
  listBodyMetrics: async () => [],
  listExerciseNameTypes: async () => [],
  listExerciseLibrary: async () => [],
}
vi.mock('@/lib/data', () => ({ getRepository: async () => repo }))

const log = (calories: number) => ({
  id: 'f1', date: TODAY, mealTypeId: 'm-lunch', foodItemId: 'x',
  calories, proteinG: 40, carbsG: 60, fatG: 20, foodItem: { name: 'Lunch bowl' },
})

beforeEach(() => {
  vi.resetModules()
  balance = { intakeKcal: 1250, loggedIntakeKcal: 600, estimatedKcal: 650, budgetKcal: 2600, remainingKcal: 1350 }
  foodLogs = [log(600)]
  summary = []
})

describe('Coach getNutritionDay (#4318)', () => {
  it('reports eatenKcal from the counted intake and keeps loggedKcal labelled', async () => {
    const { buildChatTools } = await import('@/lib/ai-chat/tools')
    const tools = buildChatTools(repo as never, USER_ID, TZ, TODAY)
    const day = await tools.getNutritionDay.execute!({ date: null }, { toolCallId: 't', messages: [] }) as unknown as Record<string, number>
    expect(day.eatenKcal).toBe(1250)
    expect(day.loggedKcal).toBe(600)
    expect(day.remainingKcal).toBe(1350)
    expect(day.eatenKcal + day.remainingKcal).toBe(2600)
  })
})

describe('daily digest (#4318)', () => {
  const digestOf = async () => {
    const { POST } = await import('@/app/api/daily-digest/route')
    const res = await POST(new Request('http://localhost/api/daily-digest', { method: 'POST' }))
    return (await res.json() as { digest: string | null }).digest
  }

  it('says 1,250 of the 2,600 budget with no targets row', async () => {
    expect(await digestOf()).toContain('You have eaten 1,250 of your 2,600 kcal budget')
  })

  it('gives a day holding only an estimate a nutrition line', async () => {
    foodLogs = []
    balance = { intakeKcal: 650, loggedIntakeKcal: 0, estimatedKcal: 650, budgetKcal: 2600, remainingKcal: 1950 }
    expect(await digestOf()).toContain('You have eaten 650 of your 2,600 kcal budget')
  })

  it('falls back to the logged total, without a budget, when the balance cannot be read', async () => {
    balance = null
    expect(await digestOf()).toContain('You have eaten 600 kcal')
  })
})

describe('weekly-summary (#4318)', () => {
  it('counts a past day\'s estimate on top of its logs, and a day with only an estimate is logged', async () => {
    summary = [{ date: YESTERDAY, calories: 600, proteinG: 40, carbsG: 60, fatG: 20 }]
    const { GET } = await import('@/app/api/nutrition/weekly-summary/route')
    const days = await (await GET()).json() as { date: string; calories: number; logged: boolean }[]
    expect(days.find(d => d.date === YESTERDAY)).toMatchObject({ calories: 1250, logged: true })

    summary = []
    const only = await (await GET()).json() as { date: string; calories: number; logged: boolean }[]
    expect(only.find(d => d.date === YESTERDAY)).toMatchObject({ calories: 650, logged: true })
    expect(only.find(d => d.date === TODAY)).toMatchObject({ calories: 0, logged: false })
  })
})
