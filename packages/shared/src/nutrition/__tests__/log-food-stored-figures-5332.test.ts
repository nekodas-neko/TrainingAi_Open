// #5332. A new food is written on the phone with the figures the server will keep for it.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { sanitiseFoodItemNutrition } from '../scan-totals'

const { fakeStore } = vi.hoisted(() => ({
  fakeStore: {
    getMealTypes: vi.fn().mockResolvedValue([]),
    upsertFoodItem: vi.fn().mockResolvedValue(undefined),
    upsertFoodLog: vi.fn().mockResolvedValue(undefined),
    queueMutation: vi.fn().mockResolvedValue(undefined),
  },
}))
vi.mock('@/lib/local-store', () => ({ getLocalStore: () => fakeStore }))
vi.mock('@/lib/local-store/push-then-revalidate', () => ({ pushThenRevalidate: vi.fn() }))
vi.mock('@/lib/cache-groups', () => ({ invalidateNutritionWrite: vi.fn(() => Promise.resolve()) }))
vi.mock('@/lib/meal-reminders', () => ({ cancelMealReminder: vi.fn(() => Promise.resolve()) }))

import { logFoodEntries, type NewFoodEntry } from '../log-food'

const FIGURES = ['servingSizeG', 'calories', 'proteinG', 'carbsG', 'fatG', 'fiberG', 'sugarG', 'sodiumMg', 'satFatG'] as const
const broth: NewFoodEntry = {
  name: 'Made-up broth', servingSizeG: 100, calories: 90, proteinG: 1, carbsG: 2, fatG: 0, satFatG: 3,
  source: 'ai', quantityMultiplier: 2,
}
const log = (entry: NewFoodEntry) => logFoodEntries([entry], '2026-12-27', 'meal', 'u1', 'Australia/Brisbane')
const pick = (o: Record<string, unknown>) => Object.fromEntries(FIGURES.map(k => [k, o[k]]))

beforeEach(() => vi.clearAllMocks())

describe('the figures a logged food is stored with (#5332)', () => {
  it('are the repaired ones on the phone, in the upload and in the row shown at once', async () => {
    const [shown] = await log(broth)
    const local = fakeStore.upsertFoodItem.mock.calls[0][0]
    const sent = fakeStore.queueMutation.mock.calls.find(([m]) => m.domain === 'food_items')![0].payload
    expect(local).toMatchObject({ calories: 12, satFatG: 0 })
    expect(shown).toMatchObject({ calories: 24, foodItem: { calories: 12 } })
    // What the server makes of the upload is what the phone already holds.
    expect(pick(sanitiseFoodItemNutrition(pick(sent), sent.source) as Record<string, unknown>)).toEqual(pick(local))
  })

  it('are the typed ones for a typed food', async () => {
    await log({ ...broth, source: 'manual' })
    expect(fakeStore.upsertFoodItem.mock.calls[0][0]).toMatchObject({ calories: 90, satFatG: 3 })
  })

  it('are left alone for a food already in the library', async () => {
    const [shown] = await log({ ...broth, foodItemId: 'f1' })
    expect(fakeStore.upsertFoodItem.mock.calls[0][0]).toMatchObject({ id: 'f1', calories: 90 })
    expect(shown.calories).toBe(180)
  })
})
