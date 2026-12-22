// #4317. A target could be set but never cleared: the route turned an explicit null into undefined,
// and the upsert skips undefined. Null clears a column; an absent key leaves it.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const authMock = vi.fn(async () => ({ user: { id: 'user-4317' } }))
const upsertNutritionTargets = vi.fn(async (_u: string, data: object) => ({ ...data }))
const updateUserGoals = vi.fn(async () => {})
const getUserGoals = vi.fn(async () => ({ calorieGoalType: 'daily' as string }))

vi.mock('@/auth', () => ({ auth: () => authMock() }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({ upsertNutritionTargets, updateUserGoals, getUserGoals }),
}))

import { PUT } from '../route'

const put = (body: unknown) =>
  PUT(new Request('http://localhost/api/nutrition/targets', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }))

describe('PUT /api/nutrition/targets — clearing', () => {
  beforeEach(() => {
    upsertNutritionTargets.mockClear(); updateUserGoals.mockClear()
    getUserGoals.mockResolvedValue({ calorieGoalType: 'daily' })
  })

  it('passes null through so the column is cleared, and leaves absent keys undefined', async () => {
    const res = await put({ proteinG: null })
    expect(res.status).toBe(200)
    const sent = upsertNutritionTargets.mock.calls[0][1] as Record<string, unknown>
    expect(sent.proteinG).toBeNull()
    expect(sent.carbsG).toBeUndefined()
    expect(sent.calories).toBeUndefined()
    expect(updateUserGoals).not.toHaveBeenCalled()
  })

  it('clearing calories clears the calorie_goal mirror', async () => {
    await put({ calories: null })
    expect((upsertNutritionTargets.mock.calls[0][1] as Record<string, unknown>).calories).toBeNull()
    expect(updateUserGoals).toHaveBeenCalledWith('user-4317', { calorieGoal: null })
  })

  it('does not touch an own calorie target when calories are cleared', async () => {
    getUserGoals.mockResolvedValue({ calorieGoalType: 'own' })
    await put({ calories: null })
    expect(updateUserGoals).not.toHaveBeenCalled()
  })

  it('still mirrors a set calorie target', async () => {
    await put({ calories: 2100 })
    expect(updateUserGoals).toHaveBeenCalledWith('user-4317', { calorieGoal: 2100 })
  })
})
