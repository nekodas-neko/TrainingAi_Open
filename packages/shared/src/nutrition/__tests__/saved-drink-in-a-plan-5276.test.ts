// #5276, #5354. Made-up foods and figures.
import { describe, it, expect } from 'vitest'
import { applyReferenceDensities, keepHeldSavedFoods, type SavedFoodForDensity } from '../food-reference/resolve'
import { planMealTotals } from '../food-source'
import { sanitiseScanMeal, settleAlcohol, sumIngredients } from '../scan-totals'
import type { NutritionIngredient } from '../../types/nutrition'

const ing = (name: string, over: Partial<NutritionIngredient> = {}): NutritionIngredient =>
  ({ name, weightG: 375, caloriesPer100g: 45, proteinPer100g: 0.5, carbsPer100g: 3.5, fatPer100g: 0, ...over })
const saved = (name: string, calories: number, over: Partial<SavedFoodForDensity> = {}): SavedFoodForDensity =>
  ({ id: name, name, source: 'barcode', servingSizeG: 100, calories, proteinG: 0.4, carbsG: 3.2, fatG: 0, ...over })
const LAGER = saved('Q5276 lager', 40)
const resolve = (i: NutritionIngredient, ...savedFoods: SavedFoodForDensity[]) =>
  applyReferenceDensities([i], { savedFoods }).ingredients

describe('a plan ingredient matched to a saved barcode drink (#5276)', () => {
  it('logs the 150 kcal on its label, not the 54 its macros come to', () => {
    const out = resolve(ing('q5276 Lager'), LAGER)
    expect(out[0]).toMatchObject({ caloriesPer100g: 40, statedEnergy: true })
    expect(planMealTotals(out).calories).toBe(150)
  })

  it('keeps the label whichever way the 40% limit is measured', () => {
    // 14.4 kcal of macros: 22 is 53% over them but only 35% under itself.
    for (const kcal of [22, 30, 60]) {
      const out = resolve(ing('Q5276 lager', { weightG: 100 }), saved('Q5276 lager', kcal))
      expect(out[0].statedEnergy).toBe(true)
      expect(planMealTotals(out).calories).toBe(kcal)
    }
  })

  it('marks no food whose calories the repair keeps, no model figure and no table row', () => {
    const bar = saved('Q5276 bar', 400, { proteinG: 20, carbsG: 40, fatG: 15 })
    expect(resolve(ing('Q5276 bar'), bar)[0]).not.toHaveProperty('statedEnergy')
    expect(resolve(ing('Q5276 lager', { statedEnergy: true }))[0]).not.toHaveProperty('statedEnergy')
    expect(resolve(ing('Q5276 lager'), { ...LAGER, source: 'ai' })[0]).not.toHaveProperty('statedEnergy')
    expect(resolve(ing('lemon juice'))[0]).not.toHaveProperty('statedEnergy')
  })

  it('counts in full in a described meal too, whatever the model says of its alcohol', () => {
    const dish = ing('Q5276 pie', { weightG: 200, caloriesPer100g: 250, proteinPer100g: 10, carbsPer100g: 25, fatPer100g: 12 })
    for (const alcoholPer100g of [0, 4]) {
      const list = settleAlcohol([...resolve(ing('Q5276 lager'), LAGER), dish].map(i => ({ ...i, alcoholPer100g })))
      expect(sanitiseScanMeal({ confidence: 'high' }, list).calories).toBe(650)
    }
  })
})

describe('changing something about a plan meal (#5276)', () => {
  const held = [
    ing('Brand Q5276 stout', { caloriesPer100g: 50, statedEnergy: true }),
    ing('Q5276 mince', { caloriesPer100g: 200, proteinPer100g: 20, carbsPer100g: 0, fatPer100g: 13 }),
  ]

  it('gives an untouched saved food its own figures back, at the new weight', () => {
    const [stout, mince, rice] = keepHeldSavedFoods([
      ing('brand q5276 stout', { weightG: 330, caloriesPer100g: 42, estimated: true }),
      ing('Q5276 mince', { caloriesPer100g: 150, estimated: true }),
      ing('Q5276 rice', { estimated: true }),
    ], held)
    expect(stout).toEqual({ ...held[0], name: 'brand q5276 stout', weightG: 330 })
    expect(mince).toMatchObject({ caloriesPer100g: 150, estimated: true })
    expect(rice).toMatchObject({ estimated: true })
  })

  it('leaves a name held twice with different figures as it came', () => {
    const twice = [held[0], { ...held[0], caloriesPer100g: 60 }]
    const back = ing('Brand Q5276 stout', { estimated: true })
    expect(keepHeldSavedFoods([back], twice)).toEqual([back])
    expect(keepHeldSavedFoods([back], [held[0], held[0]])[0].statedEnergy).toBe(true)
  })
})

describe('a meal that is one ingredient under 0.5 g (#5354)', () => {
  it('is 1 g, never the 100 g a missing serving becomes', () => {
    const pinch = [ing('Q5354 saffron', { weightG: 0.4, caloriesPer100g: 310, proteinPer100g: 11, carbsPer100g: 65, fatPer100g: 6 })]
    expect(sumIngredients(pinch).servingSizeG).toBe(1)
    expect(sanitiseScanMeal({}, pinch).servingSizeG).toBe(1)
    expect(sumIngredients([ing('Q5354 none', { weightG: 0 })]).servingSizeG).toBe(0)
  })
})
