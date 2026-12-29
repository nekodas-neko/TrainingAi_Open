// #5294. A plan meal shows what logging it gives: the 40% check is applied to each ingredient, as the
// log applies it, not to the unstated ingredients together. Made-up foods and figures.
import { describe, it, expect, vi } from 'vitest'

const h = vi.hoisted(() => ({
  logFoodEntries: vi.fn(async (..._args: unknown[]) => []),
}))
vi.mock('@trainingai/shared/nutrition/log-food', () => ({ logFoodEntries: h.logFoodEntries }))

import { computeLogMacros } from '@/lib/data/postgres/slices/nutrition'
import { replaceMealInDraft, reorderDraft } from '@/components/nutrition/meal-plan-draft'
import { logPlanMeal } from '@trainingai/shared/nutrition/log-plan-meal'
import { planMealTotals, type NewFoodEntry } from '@trainingai/shared/nutrition/food-source'
import { selectLibraryMeals } from '@trainingai/shared/nutrition/library-match'
import { sanitiseFoodItemNutrition, sanitiseScanMeal } from '@trainingai/shared/nutrition/scan-totals'
import type { MealType, NutritionIngredient } from '@trainingai/shared/types/nutrition'

const ing = (over: Partial<NutritionIngredient> = {}): NutritionIngredient => ({
  name: 'Q5294 rice', weightG: 200, caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28,
  fatPer100g: 0.3, ...over,
})
// 90 kcal per 100 g stated on 12 from macros: the log replaces it.
const invented = ing({
  name: 'Q5294 invented', weightG: 100, caloriesPer100g: 90, proteinPer100g: 1, carbsPer100g: 2,
  fatPer100g: 0,
})
const meal = [ing(), invented]

/** The diary's figure for a logged plan meal: the entries written, repaired on save, each row rounded. */
async function loggedCalories(ingredients: NutritionIngredient[]): Promise<number> {
  h.logFoodEntries.mockClear()
  await logPlanMeal(
    { name: 'Q5294', ingredients, mealTypeId: 'lunch' },
    [] as MealType[], '2026-01-01',
  )
  const entries = h.logFoodEntries.mock.calls[0]![0] as NewFoodEntry[]
  return entries.reduce((sum, e) => {
    const food = sanitiseFoodItemNutrition(e, e.source)
    return sum + computeLogMacros(food as Parameters<typeof computeLogMacros>[0], e.quantityMultiplier).calories
  }, 0)
}

describe('a plan meal’s total is what logging it gives (#5294)', () => {
  it('shows the meal from the issue as 272, not 350', async () => {
    expect(planMealTotals(meal).calories).toBe(272)
    expect(await loggedCalories(meal)).toBe(272)
  })

  it.each([
    ['a figure the log raises to nothing', [ing(), ing({ name: 'water', caloriesPer100g: 0, weightG: 250 })]],
    ['whole calories per 100 g', [ing({ weightG: 330, caloriesPer100g: 45.5, proteinPer100g: 0, carbsPer100g: 11.4, fatPer100g: 0 })]],
    ['a pinch too small to log', [ing(), ing({ name: 'salt', weightG: 0.4, caloriesPer100g: 300, carbsPer100g: 75 })]],
    ['a saved drink beside an invented figure', [
      ing({ name: 'lager', weightG: 375, caloriesPer100g: 40, proteinPer100g: 0.4, carbsPer100g: 3.2, fatPer100g: 0, statedEnergy: true }),
      invented,
    ]],
  ])('matches the log: %s', async (_case, ingredients) => {
    expect(planMealTotals(ingredients).calories).toBe(await loggedCalories(ingredients))
  })

  it('totals a redone and a reordered draft the same way', () => {
    const slot = { position: 0, targetCalories: 272, targetProteinG: 6.4, targetCarbsG: 58, targetFatG: 0.6 }
    const draft = {
      planName: 'Q5294', mealsPerDay: 1,
      variants: [{
        dayType: 'all', targetCalories: 500, targetProteinG: 20, targetCarbsG: 80, targetFatG: 5,
        meals: [{ ...slot, name: 'a', ingredients: [ing()], actual: null }],
      }],
    } as unknown as Parameters<typeof replaceMealInDraft>[0]
    const redone = replaceMealInDraft(draft, 0, { name: 'b', ingredients: meal, notes: null })
    for (const next of [redone, reorderDraft(redone, 0, 0)]) {
      const m = next.variants[0]!.meals[0]!
      expect(m.actual).toEqual(planMealTotals(m.ingredients))
      expect(m.actual!.calories).toBe(272)
    }
  })

  it('gates a library meal on what it would log', () => {
    // Pooled, the invented 150 kcal per 100 g passes and puts this far over; logged, it is replaced.
    const library = [{
      id: 'm', name: 'Q5294', mealTypeIds: [],
      ingredients: [
        ing({ name: 'chicken', weightG: 150, caloriesPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6 }),
        ing(),
        ing({ name: 'oil', weightG: 10, caloriesPer100g: 884, proteinPer100g: 0, carbsPer100g: 0, fatPer100g: 100 }),
        ing({ name: 'sauce', weightG: 100, caloriesPer100g: 150, proteinPer100g: 1, carbsPer100g: 2, fatPer100g: 0 }),
      ],
    }]
    const target = { calories: 600, proteinG: 52.9, carbsG: 58, fatG: 16 }
    const [pick] = selectLibraryMeals([{ index: 0, timeMinutes: 720, target }], library, [])
    expect(pick?.meal.id).toBe('m')
  })

  it('leaves a scanned meal’s pooled total as it was', () => {
    expect(sanitiseScanMeal({ confidence: 'high' }, meal).calories).toBe(350)
  })
})
