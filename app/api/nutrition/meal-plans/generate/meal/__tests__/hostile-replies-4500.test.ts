// #4500 — a bad reply from Google itself, through the real SDK, retry and instrument wrapper, for one
// meal (`meal-plan-generate-meal`) and for a rewrite of one (`meal-plan-edit-meal`). Only the HTTP
// `fetch` is fake (lib/ai/__tests__/helpers/fake-gemini.ts).
import { expect, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { runHostileTable, type HostileRoute } from '@/lib/ai/__tests__/helpers/hostile-table'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4500', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const insertAiCallLog = vi.fn(async (_row: unknown) => {})
const repoWrites = vi.fn()
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({
    listUserDietaryRestrictions: async () => [],
    listFoodItemsByNames: async () => [],
    insertAiCallLog: (row: unknown) => insertAiCallLog(row),
    // Any write the route made would land here.
    createMealPlan: repoWrites, saveMealPlan: repoWrites, insertMealPlan: repoWrites, upsertSavedMeal: repoWrites,
  }),
}))

import { POST } from '@/app/api/nutrition/meal-plans/generate/meal/route'

beforeEach(() => { gemini.reset(); insertAiCallLog.mockClear(); repoWrites.mockClear() })

const TARGETS = { targetCalories: 600, targetProteinG: 45, targetCarbsG: 60, targetFatG: 18 }
const goodMeal = text({
  name: 'Chicken, rice and oil', notes: 'Ten minutes.',
  ingredients: [
    { name: 'Chicken breast', weightG: 150, caloriesPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6 },
    { name: 'White rice, cooked', weightG: 200, caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3 },
    { name: 'Olive oil', weightG: 12, caloriesPer100g: 884, proteinPer100g: 0, carbsPer100g: 0, fatPer100g: 100 },
  ],
})

const mealRoute = (label: string, section: HostileRoute['section'], extra: Record<string, unknown>): HostileRoute => ({
  section, label, kind: 'object',
  call: () => POST(new Request('http://localhost/api/nutrition/meal-plans/generate/meal', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...TARGETS, ...extra }),
  })) as Promise<Response>,
  // The route answers with a meal and saves nothing: the plan is stored by a separate request.
  saved: () => repoWrites.mock.calls.length,
  savesOnSuccess: false,
  logged: () => insertAiCallLog.mock.calls.map(([r]) => r as { section: string; ok: boolean }),
  good: { script: [goodMeal], check: (_res, b) => expect(b).toMatchObject({ name: 'Chicken, rice and oil', ingredients: expect.any(Array) }) },
})

runHostileTable(mealRoute('one meal', 'meal-plan-generate-meal', {}))
runHostileTable(mealRoute('rewrite', 'meal-plan-edit-meal', {
  instruction: 'swap the rice for potato',
  currentMeal: { name: 'Chicken and rice', ingredients: [{ name: 'Rice', weightG: 200, caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3 }] },
}))
