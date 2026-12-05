import { describe, it, expect } from 'vitest'
import { CoachPatchSchema } from '@/lib/coach/patch'
import { driftAgainst } from '@/lib/coach/domains/types'
import { wholeGoal } from '@/lib/coach/domains/goals'

// #4310: calorie and water goals are whole numbers in the patch, and undo compares against the stored value.
const goalPatch = (field: string, to: number) => ({
  domain: field === 'calories' ? 'nutrition_targets' : 'user_goals',
  targetId: null,
  changes: [{ id: 'c1', field, from: 2000, to }],
})

describe('whole-number calorie and water goals (#4310)', () => {
  it.each([['calories', 2150.5], ['waterGoalMl', 2500.5], ['stepsGoal', 9000.5], ['calorieGoal', 2400.5]])('the patch schema refuses a decimal %s', (field, to) => {
    expect(CoachPatchSchema.safeParse(goalPatch(field, to)).success).toBe(false)
  })
  it.each([['calories', 2150], ['waterGoalMl', 2500], ['stepsGoal', 9000], ['calorieGoal', 2400]])('and takes a whole %s', (field, to) => {
    expect(CoachPatchSchema.safeParse(goalPatch(field, to)).success).toBe(true)
  })
  it('undo drift compares the stored value, so a stored decimal `to` still matches the row', () => {
    const stored = { id: 'c1', field: 'calories', from: 2000, to: 2150.5 } as never
    expect(driftAgainst([wholeGoal(stored)], { calories: 2150 }, undefined, 'to')).toEqual([])
  })
})
