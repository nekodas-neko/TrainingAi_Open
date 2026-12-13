// #4630 item 3 — a whole-day draft: an ingredient the allergy, avoid or excluded list rules out is dropped
// from every generated meal in code. Fake Gemini at the HTTP layer: no real model call.
import { expect, it, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal => (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4630', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/health/energy-balance-service', () => ({
  computeEnergyBalance: async () => ({ target: { recommendedKcal: 2000 }, balance: { restingBaseKcal: 2000, activeKcal: 0, targetNetKcal: 0 } }),
}))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    getNutritionTargets: async () => ({ calories: 2000, proteinG: 150, carbsG: 200, fatG: 67 }),
    listUserDietaryRestrictions: async () => [{ severity: 'allergy', label: 'Peanuts' }, { severity: 'avoid', label: 'mushroom' }],
    getMostRecentConfirmedWeightKg: async () => 72,
    listSavedMeals: async () => [],
    listMealTypes: async () => [],
    listFoodItemsByNames: async () => [],
    insertAiCallLog: async () => {},
  }),
}))

import { POST } from '@/app/api/nutrition/meal-plans/generate/route'

beforeEach(() => gemini.reset())

const ing = (name: string, weightG: number, p: number, c: number, f: number) =>
  ({ name, weightG, caloriesPer100g: p * 4 + c * 4 + f * 9, proteinPer100g: p, carbsPer100g: c, fatPer100g: f })
const meal = (name: string) => ({ name, notes: '', ingredients: [
  ing('Chicken breast', 150, 31, 0, 3.6), ing('White rice, cooked', 200, 2.7, 28, 0.3),
  ing('Peanut butter', 20, 25, 20, 50), ing('Mushrooms, sliced', 60, 3, 3, 0.3), ing('Green olives', 30, 1, 4, 15),
] })

it('drops restricted ingredients from every generated meal', async () => {
  gemini.script(text({ planName: 'Plan', restDayAdjustment: '', meals: [meal('A'), meal('B'), meal('C')] }), text({ ingredients: [] }))
  const res = await POST(new Request('http://localhost/api/nutrition/meal-plans/generate', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mealCount: 3, excludedFoods: ['olives'] }),
  }) as never)
  expect(res.status).toBe(200)
  const body = await res.json() as { variants: { meals: { ingredients: { name: string }[] }[] }[] }
  const meals = body.variants[0].meals
  expect(meals).toHaveLength(3)
  for (const m of meals) {
    const names = m.ingredients.map(i => i.name)
    expect(names).toEqual(expect.arrayContaining(['Chicken breast', 'White rice, cooked']))
    for (const gone of ['Peanut butter', 'Mushrooms, sliced', 'Green olives']) expect(names).not.toContain(gone)
  }
})
