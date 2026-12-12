// #4523. A plan tops several meals up in one request. When the model call fails in a way that is not
// retried (a 4xx, a billing refusal), the failure is reported once for the request, not once per meal.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { APICallError } from 'ai'

const h = vi.hoisted(() => ({ reportServerError: vi.fn(), failWith: undefined as unknown }))

vi.mock('@/lib/observability', () => ({ reportServerError: h.reportServerError }))
vi.mock('@/lib/ai/instrument', () => ({
  loggedGenerateObject: async () => { throw h.failWith },
  contentKey: (...p: string[]) => p.join('|'),
}))
vi.mock('ai', async importOriginal => ({ ...(await importOriginal<typeof import('ai')>()), generateObject: vi.fn() }))
// Every meal is short and no staple can close the gap, so the model is asked.
vi.mock('@trainingai/shared/nutrition/meal-split', () => ({ scaleIngredientsToTargets: (i: unknown[]) => i }))
vi.mock('@trainingai/shared/nutrition/scan-totals', () => ({ sumIngredients: () => ({ calories: 0, proteinG: 0, carbsG: 0, fatG: 0 }) }))
vi.mock('@trainingai/shared/nutrition/meal-macro-fit', () => {
  const under = { status: 'under', ratio: 0.1, delta: -20 }
  return { mealFit: () => ({ protein: under, carbs: under, fat: under }), fitDistance: () => 1, TOP_UP_MIN_IMPROVEMENT: 0.1 }
})
vi.mock('@trainingai/shared/nutrition/food-reference/staples', () => ({ planStapleTopUp: () => null }))
vi.mock('@/lib/nutrition/ingredient-densities', () => ({ resolveModelIngredients: async () => ({ ingredients: [] }) }))

const targets = { calories: 600, proteinG: 40, carbsG: 60, fatG: 20 }
const ingredients = [{ name: 'Sample food', weightG: 100 }] as never
const ctx = (abortSignal?: AbortSignal) => ({ userId: 'user-1', mealName: 'Sample meal', allergies: [], avoid: [], abortSignal })
const refusal = () => new APICallError({ message: 'bad request', url: 'https://example.test', requestBodyValues: {}, statusCode: 400 })

beforeEach(() => { h.reportServerError.mockClear(); h.failWith = refusal() })

describe('the meal top-up reports a failure once per request (#4523)', () => {
  it('three meals of one request that fail the same way write one report', async () => {
    const { scaleWithTopUp } = await import('@/lib/nutrition/meal-top-up')
    const request = new AbortController()
    for (let i = 0; i < 3; i++) {
      h.failWith = refusal() // each meal's own error object
      await scaleWithTopUp(ingredients, targets, ctx(request.signal))
    }
    expect(h.reportServerError).toHaveBeenCalledTimes(1)
    expect(h.reportServerError.mock.calls[0][1]).toMatchObject({ userId: 'user-1', url: 'meal-top-up' })
  })

  it('a second request is reported on its own', async () => {
    const { scaleWithTopUp } = await import('@/lib/nutrition/meal-top-up')
    await scaleWithTopUp(ingredients, targets, ctx(new AbortController().signal))
    h.failWith = refusal()
    await scaleWithTopUp(ingredients, targets, ctx(new AbortController().signal))
    expect(h.reportServerError).toHaveBeenCalledTimes(2)
  })

  it('a request that cannot be told apart (no signal) is still reported', async () => {
    const { scaleWithTopUp } = await import('@/lib/nutrition/meal-top-up')
    await scaleWithTopUp(ingredients, targets, ctx())
    expect(h.reportServerError).toHaveBeenCalledTimes(1)
  })

  it('a person who left is not reported, and does not use up the request\'s one report', async () => {
    const { scaleWithTopUp } = await import('@/lib/nutrition/meal-top-up')
    const request = new AbortController()
    request.abort()
    h.failWith = new DOMException('aborted', 'AbortError')
    await scaleWithTopUp(ingredients, targets, ctx(request.signal))
    expect(h.reportServerError).not.toHaveBeenCalled()
  })
})
