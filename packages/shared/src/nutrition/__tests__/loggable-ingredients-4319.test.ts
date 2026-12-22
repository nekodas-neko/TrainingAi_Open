import { describe, it, expect, vi } from 'vitest'
import { splitLoggableIngredients, ingredientIsLoggable } from '../quantity-bounds'

const ing = (name: string, weightG: number) => ({
  name, weightG, caloriesPer100g: 100, proteinPer100g: 1, carbsPer100g: 10, fatPer100g: 1,
})

describe('splitLoggableIngredients (#4319)', () => {
  it('drops a 0.4 g pinch and keeps the rest', () => {
    const { kept, dropped } = splitLoggableIngredients([ing('Rice', 150), ing('Pinch of salt', 0.4)])
    expect(kept.map(i => i.name)).toEqual(['Rice'])
    expect(dropped).toEqual(['Pinch of salt'])
  })
  it('keeps exactly the minimum, and judges against the serving it is logged on', () => {
    expect(ingredientIsLoggable(1, 100)).toBe(true)
    expect(ingredientIsLoggable(0.99, 100)).toBe(false)
    expect(ingredientIsLoggable(0.1, 10)).toBe(true)
  })
})

describe('logPlanMeal with an ingredient too small to log (#4319)', () => {
  it('logs the rest and reports the one it left out', async () => {
    const written: { name: string; quantityMultiplier: number }[] = []
    vi.resetModules()
    vi.doMock('@trainingai/shared/nutrition/log-food', () => ({
      logFoodEntries: async (entries: typeof written) => { written.push(...entries); return entries.map(() => ({})) },
    }))
    const { logPlanMeal } = await import('../log-plan-meal')
    const types = [{ id: 'm1', name: 'lunch', timeStartHour: 0, timeEndHour: 24 }] as never
    const out = await logPlanMeal(
      { name: 'Bowl', ingredients: [ing('Rice', 150), ing('Pinch of salt', 0.4)] }, types, '2026-10-07', 'u')
    expect(written.map(e => e.name)).toEqual(['Rice'])
    expect(written[0].quantityMultiplier).toBe(1.5)
    expect(out.dropped).toEqual(['Pinch of salt'])
    await expect(logPlanMeal({ name: 'Salt', ingredients: [ing('Pinch of salt', 0.4)] }, types, '2026-10-07', 'u'))
      .rejects.toThrow(/too small/)
    vi.doUnmock('@trainingai/shared/nutrition/log-food')
  })
})
