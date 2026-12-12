// #4255 item 4: one macroKcal, one set of monotony cut-offs.
import { describe, it, expect } from 'vitest'
import { macroKcal } from '@trainingai/shared/nutrition/atwater'
import { macroKcal as fromBalance } from '@trainingai/shared/nutrition/calorie-balance'
import { macroKcal as breakdown } from '@trainingai/shared/nutrition/macro-energy'
import { caloriesFromMacros } from '@trainingai/shared/nutrition/goal-recommendation'
import { MONOTONY_HIGH, MONOTONY_WATCH } from '@trainingai/shared/ai-periodization/acwr'

describe('one macroKcal', () => {
  const m = { proteinG: 150, carbsG: 200, fatG: 60 }
  it('every wrapper returns the one definition', () => {
    expect(macroKcal(m)).toBe(1940)
    expect(fromBalance).toBe(macroKcal)
    expect(caloriesFromMacros(m)).toBe(1940)
    expect(breakdown(m).total).toBe(1940)
  })
})

describe('one set of monotony cut-offs', () => {
  it('exports high above watch', () => {
    expect(MONOTONY_HIGH).toBe(2)
    expect(MONOTONY_WATCH).toBe(1.5)
  })
})
