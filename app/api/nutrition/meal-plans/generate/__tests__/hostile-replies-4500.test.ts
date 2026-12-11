// #4500 — a bad reply from Google itself, through the real SDK, retry and instrument wrapper, for a
// whole-day meal-plan draft. Only the HTTP `fetch` is fake (lib/ai/__tests__/helpers/fake-gemini.ts).
import { expect, it, vi, beforeEach } from 'vitest'
import { gemini, text, billing429 } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { runHostileTable } from '@/lib/ai/__tests__/helpers/hostile-table'
import { recordingRepository } from '@/lib/ai/__tests__/helpers/recording-repository'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal => (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4500', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const reportServerError = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))
vi.mock('@/lib/health/energy-balance-service', () => ({
  computeEnergyBalance: async () => ({
    target: { recommendedKcal: 2000 },
    balance: { restingBaseKcal: 2000, activeKcal: 0, targetNetKcal: 0 },
  }),
}))

const insertAiCallLog = vi.fn(async (_row: unknown) => {})
const recorded = recordingRepository(() => ({
    getNutritionTargets: async () => ({ calories: 2000, proteinG: 150, carbsG: 200, fatG: 67 }),
    listUserDietaryRestrictions: async () => [],
    getMostRecentConfirmedWeightKg: async () => 72,
    listSavedMeals: async () => [],
    listMealTypes: async () => [],
    listFoodItemsByNames: async () => [],
    insertAiCallLog: (row: unknown) => insertAiCallLog(row),
}), ['getNutritionTargets', 'listUserDietaryRestrictions', 'getMostRecentConfirmedWeightKg', 'listSavedMeals', 'listMealTypes', 'listFoodItemsByNames'])
vi.mock('@/lib/data', () => ({ getRepository: async () => recorded.repo }))

import { POST } from '@/app/api/nutrition/meal-plans/generate/route'

beforeEach(() => { reportServerError.mockClear(); gemini.reset(); insertAiCallLog.mockClear(); recorded.reset() })

const meal = (name: string) => ({
  name, notes: 'Quick.',
  ingredients: [
    { name: 'Chicken breast', weightG: 150, caloriesPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6 },
    { name: 'White rice, cooked', weightG: 200, caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3 },
    { name: 'Olive oil', weightG: 12, caloriesPer100g: 884, proteinPer100g: 0, carbsPer100g: 0, fatPer100g: 100 },
  ],
})

runHostileTable({
  section: 'meal-plan-generate',
  kind: 'object',
  call: () => POST(new Request('http://localhost/api/nutrition/meal-plans/generate', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mealCount: 3 }),
  })) as Promise<Response>,
  // A draft: the route persists nothing, the client reviews it and posts to /api/nutrition/meal-plans.
  saved: () => recorded.writes(),
  savesOnSuccess: false,
  reports: () => reportServerError.mock.calls,
  logged: () => insertAiCallLog.mock.calls.map(([r]) => r as { section: string; ok: boolean }),
  good: {
    script: [text({ planName: 'Test plan', restDayAdjustment: '', meals: [meal('Meal A'), meal('Meal B'), meal('Meal C')] })],
    check: (_res, b) => expect(b).toMatchObject({ planName: expect.any(String), variants: [{ meals: [{ name: 'Meal A' }, { name: 'Meal B' }, { name: 'Meal C' }] }] }),
  },
})

// A billing refusal is not retried, so `retry.ts` never reports it (issue 2815): the route's own catch has to.
it('a failed call is reported to error_events by the route', async () => {
  gemini.script(billing429())
  const res = await POST(new Request('http://localhost/api/nutrition/meal-plans/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mealCount: 3 }) }) as never)
  expect(res.status).toBe(503)
  expect(reportServerError).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ url: '/api/nutrition/meal-plans/generate' }))
})
