// #4516 — a meal plan is not sized from an energy balance that lost a read. The balance service is
// replaced by a stand-in that follows its contract: it reports each failed read by name through the
// fifth argument and still returns a (lower) figure. Only `fetch` is fake (no model call is made).
import { expect, it, vi, beforeEach } from 'vitest'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { recordingRepository } from '@/lib/ai/__tests__/helpers/recording-repository'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal => (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4516', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const errorLog = vi.hoisted(() => vi.fn(() => ''))
vi.mock('@trainingai/shared/logger', () => ({ errorLog }))

const state = vi.hoisted(() => ({ failRead: null as string | null }))
vi.mock('@/lib/health/energy-balance-service', () => ({
  computeEnergyBalance: async (_r: unknown, _u: string, _t: string, _d: string, onReadFailure?: (read: string) => void) => {
    // A lost read lowers the budget, exactly the figure the route must not store.
    if (state.failRead) onReadFailure?.(state.failRead)
    const rest = state.failRead ? 1400 : 2000
    return { target: { recommendedKcal: rest }, balance: { restingBaseKcal: rest, activeKcal: 0, targetNetKcal: 0 } }
  },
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

beforeEach(() => { gemini.reset(); insertAiCallLog.mockClear(); recorded.reset(); errorLog.mockClear(); state.failRead = null })

const meal = (name: string) => ({
  name, notes: 'Quick.',
  ingredients: [
    { name: 'Chicken breast', weightG: 150, caloriesPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6 },
    { name: 'White rice, cooked', weightG: 200, caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3 },
    { name: 'Olive oil', weightG: 12, caloriesPer100g: 884, proteinPer100g: 0, carbsPer100g: 0, fatPer100g: 100 },
  ],
})
const call = () => POST(new Request('http://localhost/api/nutrition/meal-plans/generate', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mealCount: 3 }),
}) as never) as Promise<Response>

it('refuses a plan when the balance lost a read, then builds the full target once the read is healthy', async () => {
  gemini.script(text({ planName: 'Test plan', restDayAdjustment: '', meals: [meal('A'), meal('B'), meal('C')] }))

  state.failRead = 'food'
  const refused = await call()
  expect(refused.status).toBe(503)
  expect(refused.headers.get('Cache-Control')).toBe('private, no-store')
  const body = await refused.json()
  expect(Object.keys(body)).toEqual(['error'])
  expect(JSON.stringify(body)).not.toMatch(/food|\d/)
  expect(gemini.requests).toHaveLength(0)
  expect(recorded.writes()).toEqual([])
  expect(insertAiCallLog).not.toHaveBeenCalled()
  expect(errorLog).toHaveBeenCalledWith(expect.any(Error), expect.any(String), { reads: ['food'] })

  state.failRead = null
  const ok = await call()
  expect(ok.status).toBe(200)
  expect(await ok.json()).toMatchObject({ targetCalories: 2000 })
  expect(gemini.requests.length).toBeGreaterThan(0)
})
