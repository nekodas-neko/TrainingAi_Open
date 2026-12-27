// #5270. A plan meal copied from a saved food logs that food's calories. Made-up foods and figures.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { z } from 'zod'

const h = vi.hoisted(() => ({ logFoodEntries: vi.fn(async (..._args: unknown[]) => []) }))
vi.mock('@trainingai/shared/nutrition/log-food', () => ({ logFoodEntries: h.logFoodEntries }))

import { logPlanMeal, ingredientToEntry } from '@trainingai/shared/nutrition/log-plan-meal'
import { savedMealToIngredients } from '@trainingai/shared/nutrition/saved-meal-ingredients'
import { planIngredientSource, withoutStatedEnergy, type NewFoodEntry } from '@trainingai/shared/nutrition/food-source'
import { sanitiseFoodItemNutrition, sanitiseNutrition, perServing } from '@trainingai/shared/nutrition/scan-totals'
import { scaleIngredientsToTargets } from '@trainingai/shared/nutrition/meal-split'
import { applyReferenceDensities } from '@trainingai/shared/nutrition/food-reference/resolve'
import { ModelIngredientSchema } from '@trainingai/shared/nutrition/ingredient-schema'
import {
  NutritionIngredientSchema, SavedNutritionIngredientsSchema,
} from '@trainingai/shared/validators/nutrition-ingredient'
import type { NutritionIngredient, SavedMeal, MealType } from '@trainingai/shared/types/nutrition'

const beer = { name: 'Q5270 lager', servingSizeG: 375, calories: 150, proteinG: 1.5, carbsG: 12, fatG: 0 }
const savedBeer = (source: string): SavedMeal => ({
  id: 'm', name: 'Q5270', servings: 1,
  items: [{ foodItemId: 'f', quantityMultiplier: 1, foodItem: { ...beer, id: 'f', source } }],
}) as unknown as SavedMeal
const fromSaved = (source = 'barcode') => savedMealToIngredients(savedBeer(source))

/** What `createFoodItem` and the server store for an entry, times the quantity logged. */
const logged = (e: NewFoodEntry) =>
  sanitiseFoodItemNutrition(e, e.source).calories! * e.quantityMultiplier

const MEAL_TYPES = [{ id: 'all', timeStartHour: 0, timeEndHour: 24, sortOrder: 0 }] as unknown as MealType[]
const logMeal = async (ingredients: NutritionIngredient[]) => {
  await logPlanMeal({ name: 'Q5270', ingredients }, MEAL_TYPES, '2026-12-27', 'u', new Date('2026-12-27T02:00:00Z'))
  return h.logFoodEntries.mock.calls[0][0] as NewFoodEntry[]
}

beforeEach(() => h.logFoodEntries.mockClear())

describe('logging a plan meal filled from a saved food (#5270)', () => {
  it.each(['barcode', 'text', 'manual'])('a saved %s beer logs its 150 kcal, not 54', async source => {
    const [entry] = await logMeal(fromSaved(source))
    expect(logged(entry)).toBe(150)
    expect(entry.source).toBe('manual')
  })

  it('scales the stated calories with the portion', () => {
    const [ing] = fromSaved()
    expect(logged(ingredientToEntry({ ...ing, weightG: 750 }))).toBe(300)
    expect(logged(ingredientToEntry(perServing([ing], 3)[0]))).toBe(50)
    const [scaled] = scaleIngredientsToTargets([ing], { proteinG: 2, carbsG: 18, fatG: 0 })
    expect((scaled as NutritionIngredient).statedEnergy).toBe(true)
  })

  it('an ordinary saved food still logs as before', () => {
    const rice = { ...fromSaved()[0], caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3 }
    expect(ingredientToEntry(rice).source).toBe('ai')
  })

  it('an ingredient from a model-made saved food carries no origin', () => {
    expect(fromSaved('ai')[0]).not.toHaveProperty('statedEnergy')
  })

  it('a model-made ingredient is still repaired', async () => {
    const { statedEnergy: _, ...invented } = fromSaved()[0]
    const [entry] = await logMeal([invented])
    expect(entry.source).toBe('ai')
    expect(logged(entry)).toBe(52.5)
  })

  it('a stored ingredient without the field parses and behaves as before', () => {
    const { statedEnergy: _, ...old } = fromSaved()[0]
    expect(SavedNutritionIngredientsSchema.parse([old])).toEqual([old])
    expect(planIngredientSource(old)).toBe('ai')
  })
})

describe('the origin and the model (#5270)', () => {
  it('is not read from model output, and code’s own pass drops it', () => {
    const [ing] = fromSaved()
    expect(ModelIngredientSchema.parse(ing)).not.toHaveProperty('statedEnergy')
    const [resolved] = applyReferenceDensities([ing], { table: [] }).ingredients
    expect(resolved).not.toHaveProperty('statedEnergy')
  })

  it('is stripped from what the rewrite route is sent', () => {
    expect(withoutStatedEnergy(fromSaved())[0]).not.toHaveProperty('statedEnergy')
  })

  it('is kept by the save schema', () => {
    expect(SavedNutritionIngredientsSchema.parse(fromSaved())[0].statedEnergy).toBe(true)
  })
})

// The shapes at tag v1.558.0, the older server and phone.
const oldSaved = NutritionIngredientSchema.extend({ estimated: z.boolean().optional() })

describe('mixed versions (#5270)', () => {
  it('an older server accepts a flagged ingredient on a save, and drops the flag', () => {
    expect(oldSaved.parse(fromSaved()[0])).not.toHaveProperty('statedEnergy')
  })

  it('an older server’s strict rewrite route accepts the stripped ingredient', () => {
    expect(oldSaved.strict().safeParse(fromSaved()[0]).success).toBe(false)
    expect(oldSaved.strict().safeParse(withoutStatedEnergy(fromSaved())[0]).success).toBe(true)
  })

  it('a newer app’s log keeps its figures under the older server’s repair rule', () => {
    const e = ingredientToEntry(fromSaved()[0])
    // 'manual' is kept as sent by both rules; the older rule would have cut the same food as 'barcode'.
    expect(e.source).toBe('manual')
    expect(sanitiseNutrition(e).calories).not.toBe(e.calories)
  })
})
