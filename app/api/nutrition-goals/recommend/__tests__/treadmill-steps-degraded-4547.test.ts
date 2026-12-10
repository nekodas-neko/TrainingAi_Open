// #4547. A lost treadmill-steps read is named on the answer; the stored recommendation is the same
// either way (nothing computed or saved changes). Made-up profile and numbers, stubs only.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const USER = { id: '00000000-0000-4000-8000-000000004547', dateOfBirth: '1993-01-01', heightCm: 170, sex: 'male', activityLevel: 'moderate', timezone: 'Australia/Brisbane', fitnessGoal: 'recomp' }
let failActivity = false
let created: Record<string, unknown>[] = []
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: USER })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    getUserById: async () => USER,
    getUserGoals: async () => ({ stepsGoal: 8000, stepsGoalType: 'manual', calorieGoal: 2000, calorieGoalType: 'manual', waterGoalMl: 2500, waterGoalType: 'manual' }),
    listActivityLogs: async () => { if (failActivity) throw new Error('down'); return [] },
    getNutritionTargets: async () => ({ calories: 2000, proteinG: 150, carbsG: 200, fatG: 60 }),
    listBodyMetrics: async () => [{ date: new Date().toISOString().slice(0, 10), weightKg: 80 }],
    getWorkoutSessionsFrom: async () => [],
    listRecentPersonalRecords: async () => [],
    getActiveProgram: async () => null,
    getLatestMeasuredRmr: async () => null,
    getBodyFatCalibration: async () => null,
    createGoalRecommendation: async (_u: string, row: Record<string, unknown>) => { created.push(row); return { id: 'rec-1' } },
  }),
}))
import { POST } from '../route'

const call = async () => {
  const res = await POST(new Request('http://t/api/nutrition-goals/recommend', { method: 'POST' }))
  return { status: res.status, body: await res.json() as Record<string, unknown> }
}
beforeEach(() => { failActivity = false; created = []; vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T02:00:00Z') }) })

describe('nutrition-goals/recommend treadmill steps (#4547)', () => {
  it('healthy: no degraded key', async () => {
    const { status, body } = await call()
    expect(status).toBe(200)
    expect('degraded' in body).toBe(false)
  })
  it('lost read: named on the answer, stored recommendation unchanged', async () => {
    const healthy = await call()
    const storedHealthy = created[0]
    failActivity = true
    const lost = await call()
    expect(lost.body.degraded).toEqual(['treadmill steps'])
    const { degraded: _d, ...rest } = lost.body
    expect(rest).toEqual(healthy.body)
    expect(created[1]).toEqual(storedHealthy)
  })
})
