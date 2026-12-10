// #4500 — the top-up (`meal-plan-top-up`) given a bad reply from Google itself. It is a step inside the
// one-meal route, reached by a meal that is short of a macro and that no staple can fix by arithmetic,
// so the model is asked. Only the HTTP `fetch` is fake (lib/ai/__tests__/helpers/fake-gemini.ts).
import { expect, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { runHostileTable } from '@/lib/ai/__tests__/helpers/hostile-table'
import { recordingRepository } from '@/lib/ai/__tests__/helpers/recording-repository'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal => (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4500' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const reportServerError = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))

const insertAiCallLog = vi.fn(async (_row: unknown) => {})
const recorded = recordingRepository(() => ({
    listUserDietaryRestrictions: async () => [],
    listFoodItemsByNames: async () => [],
    insertAiCallLog: (row: unknown) => insertAiCallLog(row),
}), ['listUserDietaryRestrictions', 'listFoodItemsByNames'])
vi.mock('@/lib/data', () => ({ getRepository: async () => recorded.repo }))

import { POST } from '@/app/api/nutrition/meal-plans/generate/meal/route'

beforeEach(() => { reportServerError.mockClear(); gemini.reset(); insertAiCallLog.mockClear(); recorded.reset() })

// A made-up protein food the bundled table does not know: no staple matches its style, so a carb gap
// goes to the model, and the resize alone cannot add carbohydrate.
const firstReply = text({
  name: 'Protein jelly',
  notes: '',
  ingredients: [{ name: 'Zorblat protein jelly', weightG: 300, caloriesPer100g: 120, proteinPer100g: 25, carbsPer100g: 0, fatPer100g: 1 }],
})
const goodTopUp = text({ ingredients: [{ name: 'Zorblat grain', weightG: 150, caloriesPer100g: 350, proteinPer100g: 8, carbsPer100g: 75, fatPer100g: 2 }] })

runHostileTable({
  section: 'meal-plan-top-up',
  kind: 'object',
  call: () => POST(new Request('http://localhost/api/nutrition/meal-plans/generate/meal', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ targetCalories: 700, targetProteinG: 50, targetCarbsG: 90, targetFatG: 10 }),
  })) as Promise<Response>,
  saved: () => recorded.writes(),
  reports: () => reportServerError.mock.calls,
  logged: () => insertAiCallLog.mock.calls.map(([r]) => r as { section: string; ok: boolean }),
  degrades: {
    first: firstReply,
    // The gap stands: the meal comes back as the plain resize, with its one ingredient.
    check: body => expect(body).toMatchObject({ name: 'Protein jelly', ingredients: [{ name: 'Zorblat protein jelly' }] }),
  },
  good: { script: [goodTopUp], check: (_res, b) => expect(b).toMatchObject({ name: 'Protein jelly' }) },
})
