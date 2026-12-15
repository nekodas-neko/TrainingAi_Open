import { describe, expect, it } from 'vitest'
import { FOOD_SOURCES_TOP, foodSources, type FoodSourceRow } from '@trainingai/shared/nutrition/food-sources'

// Made-up foods.
const food = (over: Partial<FoodSourceRow> & { name: string }): FoodSourceRow => ({
  brand: null, servingSizeG: 100, calories: 100, proteinG: 10, carbsG: 5, fatG: 2, fiberG: 1, quantity: 1, logs: 1, ...over,
})

describe('foodSources', () => {
  it('multiplies grams by the summed quantity multiplier and shares them out of the whole total', () => {
    const r = foodSources([food({ name: 'Oats', proteinG: 5, fiberG: 4, quantity: 3, logs: 2 }), food({ name: 'Eggs', proteinG: 12, fiberG: 0, quantity: 1 })], 7)
    expect(r.days).toBe(7)
    expect(r.protein.totalG).toBe(27)
    expect(r.protein.top.map((f) => [f.name, f.grams])).toEqual([['Oats', 15], ['Eggs', 12]])
    expect(r.protein.top[0].sharePct).toBeCloseTo((15 / 27) * 100, 6)
    expect(r.fibre.top.map((f) => [f.name, f.grams])).toEqual([['Oats', 12]])
  })

  it('merges two saved copies of one food by identity, and keeps a different serving or brand apart', () => {
    const r = foodSources(
      [
        food({ name: 'Greek Yogurt ', brand: 'Acme', quantity: 1, logs: 1 }),
        food({ name: 'greek  yogurt', brand: 'ACME', quantity: 2, logs: 3 }),
        food({ name: 'Greek Yogurt', brand: 'Acme', servingSizeG: 170, quantity: 1 }),
        food({ name: 'Greek Yogurt', brand: 'Other', quantity: 1 }),
      ],
      5,
    )
    expect(r.protein.top).toHaveLength(3)
    expect(r.protein.top[0]).toMatchObject({ grams: 30, logs: 4 })
  })

  it('leaves a food with no stored fibre out of fibre, and counts its logs', () => {
    const r = foodSources([food({ name: 'Chicken', fiberG: null, logs: 4 }), food({ name: 'Lentils', fiberG: 8, logs: 2 })], 3)
    expect(r.fibre.top.map((f) => f.name)).toEqual(['Lentils'])
    expect(r.fibre.totalG).toBe(8)
    expect(r.fibre.logsWithoutFibre).toBe(4)
    expect(r.fibre.top[0].sharePct).toBe(100)
  })

  it('keeps ten, with the whole total as the denominator, and breaks ties by name', () => {
    const rows = Array.from({ length: 12 }, (_, i) => food({ name: `Food ${String.fromCharCode(97 + i)}`, proteinG: 10 }))
    const r = foodSources(rows, 30)
    expect(r.protein.top).toHaveLength(FOOD_SOURCES_TOP)
    expect(r.protein.top.map((f) => f.name)[0]).toBe('Food a')
    expect(r.protein.totalG).toBe(120)
    expect(r.protein.top[0].sharePct).toBeCloseTo(100 / 12, 6)
  })

  it('an empty window answers zero, and a food with zero protein is no source', () => {
    expect(foodSources([], 0)).toEqual({ days: 0, protein: { totalG: 0, top: [] }, fibre: { totalG: 0, top: [], logsWithoutFibre: 0 } })
    expect(foodSources([food({ name: 'Water', proteinG: 0, fiberG: 0 })], 1).protein.top).toEqual([])
  })
})
