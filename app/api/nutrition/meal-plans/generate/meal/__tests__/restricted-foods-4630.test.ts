// #4630 item 3 — one generated meal: an ingredient the person's allergy, avoid or excluded list rules out
// is dropped in code after the model answers. Fake Gemini at the HTTP layer: no real model call.
import { expect, it, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal => (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4630', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    listUserDietaryRestrictions: async () => [
      { severity: 'allergy', label: 'Peanuts' }, { severity: 'avoid', label: 'mushroom' },
    ],
    listFoodItemsByNames: async () => [],
    insertAiCallLog: async () => {},
  }),
}))

import { POST } from '@/app/api/nutrition/meal-plans/generate/meal/route'

beforeEach(() => gemini.reset())

const ing = (name: string, weightG: number, p: number, c: number, f: number) =>
  ({ name, weightG, caloriesPer100g: p * 4 + c * 4 + f * 9, proteinPer100g: p, carbsPer100g: c, fatPer100g: f })

it('drops allergy, avoid and excluded ingredients from the model\'s meal and keeps the rest', async () => {
  gemini.script(
    text({ name: 'Bowl', notes: '', ingredients: [
      ing('Chicken breast', 150, 31, 0, 3.6), ing('White rice, cooked', 200, 2.7, 28, 0.3),
      ing('Peanut butter', 20, 25, 20, 50), ing('Mushrooms, sliced', 60, 3, 3, 0.3), ing('Green olives', 30, 1, 4, 15),
    ] }),
    text({ ingredients: [] }),
  )
  const res = await POST(new Request('http://localhost/api/nutrition/meal-plans/generate/meal', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ targetCalories: 600, targetProteinG: 45, targetCarbsG: 60, targetFatG: 18, excludedFoods: ['olives'] }),
  }) as never)
  const body = await res.json() as { ingredients: { name: string }[] }
  expect(res.status).toBe(200)
  // The scaler may add a staple of its own; what must be absent is every restricted food.
  const names = body.ingredients.map(i => i.name)
  expect(names).toEqual(expect.arrayContaining(['Chicken breast', 'White rice, cooked']))
  for (const gone of ['Peanut butter', 'Mushrooms, sliced', 'Green olives']) expect(names).not.toContain(gone)
})
