// #5275. A plan's totals count a saved food's stated calories, and match what logging the meal gives.
// Made-up foods and figures.
import { describe, it, expect, vi } from 'vitest'

const h = vi.hoisted(() => ({
  logFoodEntries: vi.fn(async (..._args: unknown[]) => []),
  createFoodItem: vi.fn(async (..._args: unknown[]) => ({ id: 'copied' })),
}))
vi.mock('@trainingai/shared/nutrition/log-food', () => ({ logFoodEntries: h.logFoodEntries }))
vi.mock('@trainingai/shared/nutrition/create-food-item', () => ({ createFoodItem: h.createFoodItem }))
vi.mock('@/lib/cache-groups', () => ({ invalidateSavedMeals: vi.fn() }))

import { ingredientToEntry, logPlanMeal } from '@trainingai/shared/nutrition/log-plan-meal'
import { savePlanMealToLibrary } from '@trainingai/shared/nutrition/save-plan-meal'
import type { NewFoodEntry } from '@trainingai/shared/nutrition/food-source'
import { savedMealToIngredients } from '@trainingai/shared/nutrition/saved-meal-ingredients'
import { sanitiseFoodItemNutrition, sumIngredients } from '@trainingai/shared/nutrition/scan-totals'
import { selectLibraryMeals } from '@trainingai/shared/nutrition/library-match'
import type { MealType, NutritionIngredient, SavedMeal } from '@trainingai/shared/types/nutrition'

const ing = (over: Partial<NutritionIngredient> = {}): NutritionIngredient => ({
  name: 'Q5275 lager', weightG: 375, caloriesPer100g: 40, proteinPer100g: 0.4, carbsPer100g: 3.2,
  fatPer100g: 0, statedEnergy: true, ...over,
})
const rice = ing({
  name: 'Q5275 rice', weightG: 200, caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28,
  fatPer100g: 0.3, statedEnergy: undefined,
})
// 90 kcal per 100 g stated on 12 from macros: a model's invention, which the check replaces.
const invented = ing({
  name: 'Q5275 invented', weightG: 100, caloriesPer100g: 90, proteinPer100g: 1, carbsPer100g: 2,
  fatPer100g: 0, statedEnergy: undefined,
})

/** What `createFoodItem` and the server store for a plan ingredient, times the quantity logged. */
const logged = (i: NutritionIngredient) => {
  const e = ingredientToEntry(i)
  return sanitiseFoodItemNutrition(e, e.source).calories! * e.quantityMultiplier
}

describe('plan totals with a saved food’s stated calories (#5275)', () => {
  it('shows a saved beer as its 150 kcal, not 54', () => {
    const saved = savedMealToIngredients({
      id: 'm', name: 'Q5275', servings: 1,
      items: [{
        foodItemId: 'f', quantityMultiplier: 1,
        foodItem: {
          id: 'f', name: 'Q5275 lager', source: 'barcode', servingSizeG: 375, calories: 150,
          proteinG: 1.5, carbsG: 12, fatG: 0,
        },
      }],
    } as unknown as SavedMeal)
    expect(sumIngredients(saved)).toEqual({ servingSizeG: 375, calories: 150, proteinG: 1.5, carbsG: 12, fatG: 0 })
    expect(sumIngredients(saved).calories).toBe(logged(saved[0]))
  })

  it('judges the other ingredients without the stated one', () => {
    // Together: 260 + 90 + 150 = 500 stated on 320 from macros. The rice alone passes the check,
    expect(sumIngredients([ing(), rice]).calories).toBe(410)
    // and an invented figure alone does not, however well the beer beside it is labelled.
    expect(sumIngredients([ing(), invented]).calories).toBe(162)
    expect(sumIngredients([invented]).calories).toBe(12)
  })

  it.each([
    ['a beer', ing()],
    ['a fraction of a calorie per 100 g', ing({ caloriesPer100g: 45.5, carbsPer100g: 3 })],
    ['no stated calories, macros only', ing({ caloriesPer100g: 0 })],
    ['nothing at all', ing({ caloriesPer100g: 0, proteinPer100g: 0, carbsPer100g: 0 })],
    ['pure fat', ing({ caloriesPer100g: 900, fatPer100g: 100, proteinPer100g: 0, carbsPer100g: 0 })],
    ['past pure fat and far off the macros', ing({ caloriesPer100g: 1000 })],
    ['below its macros, as a fibre label is', ing({ caloriesPer100g: 8 })],
    ['past pure fat but near the macros', ing({ caloriesPer100g: 950, fatPer100g: 100, proteinPer100g: 0, carbsPer100g: 0 })],
  ])('previews what logging gives: %s', (_, i) => {
    expect(sumIngredients([i]).calories).toBe(Math.round(logged(i)))
  })

  it('keeps energy past pure fat, as the log does', () => {
    expect(sumIngredients([ing({ caloriesPer100g: 1000 })]).calories).toBe(3750)
  })

  it('judges a library meal on the drink’s full calories', () => {
    const slot = { index: 0, timeMinutes: 720, target: { calories: 150, proteinG: 1.5, carbsG: 12, fatG: 0 } }
    const library = [{ id: 'm', name: 'Q5275', mealTypeIds: [], ingredients: [ing()] }]
    // On target by its full calories; cut to macros it read as 54 and was turned away.
    expect(selectLibraryMeals([slot], library, [])).toHaveLength(1)
  })
})

describe('a hand-typed food past pure fat with no macros (#5275)', () => {
  // 280 kcal on a 30 g serving: more than pure fat, usually a serving size typed wrong.
  const meal = () => savedMealToIngredients({
    id: 'm', name: 'Q5275', servings: 1,
    items: [{
      foodItemId: 'f', quantityMultiplier: 1,
      foodItem: {
        id: 'f', name: 'Q5275 bar', source: 'manual', servingSizeG: 30, calories: 280,
        proteinG: 0, carbsG: 0, fatG: 0,
      },
    }],
  } as unknown as SavedMeal)
  const stored = (e: NewFoodEntry) =>
    Math.round(sanitiseFoodItemNutrition(e, e.source).calories! * e.quantityMultiplier)

  it('previews, logs and copies to the library the 280 kcal typed', async () => {
    expect(sumIngredients(meal()).calories).toBe(280)

    const mealTypes = [{ id: 'all', timeStartHour: 0, timeEndHour: 24, sortOrder: 0 }] as unknown as MealType[]
    await logPlanMeal({ name: 'Q5275', ingredients: meal() }, mealTypes, '2026-12-28', 'u', new Date('2026-12-28T02:00:00Z'))
    expect(stored((h.logFoodEntries.mock.calls[0][0] as NewFoodEntry[])[0])).toBe(280)

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })))
    await savePlanMealToLibrary({ name: 'Q5275', ingredients: meal() })
    expect(stored(h.createFoodItem.mock.calls[0][0] as NewFoodEntry)).toBe(280)
    vi.unstubAllGlobals()
  })
})

// The totals as they were before #5275, kept to show a list without a stated figure is untouched.
function before(ingredients: NutritionIngredient[]) {
  let servingSizeG = 0, proteinG = 0, carbsG = 0, fatG = 0, calFromPer100 = 0
  for (const i of ingredients) {
    const w = Math.max(0, Number(i.weightG) || 0)
    servingSizeG += w
    proteinG += Math.max(0, Number(i.proteinPer100g) || 0) * w / 100
    carbsG += Math.max(0, Number(i.carbsPer100g) || 0) * w / 100
    fatG += Math.max(0, Number(i.fatPer100g) || 0) * w / 100
    calFromPer100 += Math.max(0, Number(i.caloriesPer100g) || 0) * w / 100
  }
  const atwater = proteinG * 4 + carbsG * 4 + fatG * 9
  const calories = calFromPer100 > 0 && Math.abs(calFromPer100 - atwater) / Math.max(atwater, 1) <= 0.4
    ? calFromPer100
    : atwater
  return {
    servingSizeG: servingSizeG > 0 ? Math.max(1, Math.round(servingSizeG)) : 0, // #5354: under 0.5 g is 1 g
    calories: Math.round(calories),
    proteinG: Math.round(proteinG * 10) / 10,
    carbsG: Math.round(carbsG * 10) / 10,
    fatG: Math.round(fatG * 10) / 10,
  }
}

describe('a list with no stated figure (#5275)', () => {
  it('totals exactly as before, over random lists', () => {
    let seed = 5275
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    // Mostly plain figures, with the junk the function has always tolerated.
    const figure = (max: number) => {
      const r = random()
      if (r < 0.05) return 0
      if (r < 0.08) return -random() * max
      if (r < 0.1) return NaN
      return random() < 0.5 ? Math.round(random() * max) : random() * max
    }
    for (let run = 0; run < 20000; run++) {
      const list = Array.from({ length: Math.floor(random() * 8) }, () => {
        const i = ing({
          weightG: figure(800), proteinPer100g: figure(60), carbsPer100g: figure(80),
          fatPer100g: figure(60), statedEnergy: random() < 0.5 ? false : undefined,
        })
        // Half near the macros, so both sides of the 40% line are reached.
        i.caloriesPer100g = random() < 0.5
          ? (4 * (i.proteinPer100g || 0) + 4 * (i.carbsPer100g || 0) + 9 * (i.fatPer100g || 0)) * (0.5 + random())
          : figure(1000)
        return i
      })
      expect(sumIngredients(list)).toStrictEqual(before(list))
    }
  })
})
