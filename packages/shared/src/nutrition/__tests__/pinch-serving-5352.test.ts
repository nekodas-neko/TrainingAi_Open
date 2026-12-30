// #5352. An ingredient under 0.5 g got a serving of 0 g, which is stored as 100 g. Made-up figures.
import { describe, expect, it } from 'vitest'
import { ingredientsToEntries, loggedEntriesTotals, sumIngredientEntries } from '../food-source'
import { sanitiseFoodItemNutrition } from '../scan-totals'
import { QUANTITY_MULTIPLIER_MIN } from '../quantity-bounds'

const ing = (weightG: number) => ({
  name: 'Made-up powder', weightG, caloriesPer100g: 300, proteinPer100g: 10, carbsPer100g: 60, fatPer100g: 0,
})

describe('a pinch logged as its own food', () => {
  it.each(['ai', 'manual', 'barcode', 'text'] as const)('keeps its calories per gram when saved as %s', source => {
    const [entry] = ingredientsToEntries([ing(0.4)], 1, source)
    const saved = sanitiseFoodItemNutrition(entry, entry.source)
    expect(saved.servingSizeG).toBe(10)
    expect(saved.calories! / saved.servingSizeG!).toBe(3)
    expect(saved.proteinG).toBe(1)
    expect(saved.carbsG).toBe(6)
    // 0.4 g of it is logged.
    expect(entry.quantityMultiplier * saved.servingSizeG!).toBeCloseTo(0.4, 6)
    expect(loggedEntriesTotals([entry]).calories).toBe(1)
  })

  it('follows the meal quantity and never asks for less than the write accepts', () => {
    expect(ingredientsToEntries([ing(0.4)], 2)[0].quantityMultiplier).toBe(0.08)
    expect(ingredientsToEntries([ing(0.4)], 0.01)[0].quantityMultiplier).toBe(QUANTITY_MULTIPLIER_MIN)
    expect(ingredientsToEntries([ing(0.05)], 1)[0].quantityMultiplier).toBe(QUANTITY_MULTIPLIER_MIN)
  })

  it('leaves 0.5 g and up as they were', () => {
    expect(ingredientsToEntries([ing(0.5)], 1)[0]).toMatchObject({ servingSizeG: 1, calories: 2, quantityMultiplier: 1 })
    expect(ingredientsToEntries([ing(40)], 2)[0]).toMatchObject({ servingSizeG: 40, calories: 120, quantityMultiplier: 2 })
  })

  it('does not change what the web review totals', () => {
    expect(sumIngredientEntries([ing(40), ing(0.4)])).toEqual({
      servingSizeG: 40, calories: 121, proteinG: 4, carbsG: 24.2, fatG: 0,
    })
  })
})
