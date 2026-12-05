// #4327: `water_goal_ml` and `calorie_goal` are integer columns; a decimal answered 500.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const updateUserGoals = vi.fn(async () => {})
const getUserGoals = vi.fn(async () => ({ calorieGoalType: 'daily' as const }))
const upsertNutritionTargets = vi.fn(async () => {})

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u1' } }) }))
vi.mock('@/lib/data', () => ({ getRepository: async () => ({ updateUserGoals, getUserGoals, upsertNutritionTargets }) }))

import { PATCH } from '../route'

const req = (body: unknown) =>
  new NextRequest('http://localhost/api/user/goals', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('PATCH /api/user/goals — decimals are rounded', () => {
  beforeEach(() => { updateUserGoals.mockClear(); upsertNutritionTargets.mockClear() })

  it('rounds a decimal water goal', async () => {
    const res = await PATCH(req({ waterGoalMl: 2500.6 }))
    expect(res.status).toBe(200)
    expect(updateUserGoals).toHaveBeenCalledWith('u1', { waterGoalMl: 2501 })
  })

  it('writes an own calorie target as whole kcal', async () => {
    const res = await PATCH(req({ calorieGoal: 2150.5, calorieGoalType: 'own' }))
    expect(res.status).toBe(200)
    expect(updateUserGoals).toHaveBeenCalledWith('u1', { calorieGoal: 2150, calorieGoalType: 'own' })
  })
})
