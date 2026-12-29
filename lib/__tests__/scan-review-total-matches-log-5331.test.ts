import { describe, expect, it } from 'vitest'
import {
  ingredientsToEntries, loggedEntriesTotals, logsOneFoodPerIngredient,
} from '@trainingai/shared/nutrition/food-source'
import { scanResultToEntries } from '@trainingai/shared/nutrition/log-food'
import type { NutritionScanResult } from '@trainingai/shared/types/nutrition'

// #5331. One condition says whether a meal is logged one food per ingredient, and one function says
// what those rows will hold. Made-up foods and figures.
const rice = { name: 'Q5331 rice', weightG: 200, caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3 }
const sauce = { name: 'Q5331 sauce', weightG: 100, caloriesPer100g: 90, proteinPer100g: 1, carbsPer100g: 2, fatPer100g: 0 }
const scan = {
  name: 'Q5331', servingSizeG: 300, calories: 350, proteinG: 6.4, carbsG: 58, fatG: 0.6, ingredients: [rice, sauce],
} as NutritionScanResult

describe('a scanned meal’s logged total (#5331)', () => {
  it('splits only a meal of two or more', () => {
    expect([undefined, [], [rice], [rice, sauce]].map(logsOneFoodPerIngredient)).toEqual([false, false, false, true])
    expect(scanResultToEntries({ ...scan, ingredients: [rice] }, 1)).toHaveLength(1)
    expect(scanResultToEntries(scan, 1)).toHaveLength(2)
  })

  it('totals the rows after the save repair, at a quantity', () => {
    expect(loggedEntriesTotals(ingredientsToEntries([rice, sauce], 1))).toEqual(
      { calories: 272, proteinG: 6.4, carbsG: 58, fatG: 0.6 })
    expect(loggedEntriesTotals(ingredientsToEntries([rice, sauce], 1.5)).calories).toBe(408)
  })

  it('logs the same entries as before', () => {
    expect(scanResultToEntries(scan, 1)).toEqual([
      { name: 'Q5331 rice', servingSizeG: 200, calories: 260, proteinG: 5.4, carbsG: 56, fatG: 0.6, source: 'ai', quantityMultiplier: 1 },
      { name: 'Q5331 sauce', servingSizeG: 100, calories: 90, proteinG: 1, carbsG: 2, fatG: 0, source: 'ai', quantityMultiplier: 1 },
    ])
  })
})
