// #5267 — a drink that is photographed or described keeps its alcohol's calories. The model is a
// made-up reply; every food, drink and figure here is invented.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { sanitiseFoodItemNutrition, sumIngredients } from '@trainingai/shared/nutrition/scan-totals'
import { ingredientsToEntries, planIngredientSource, scanOriginToSource } from '@trainingai/shared/nutrition/food-source'
import { scanResultToEntries } from '@trainingai/shared/nutrition/log-food'
import { savedMealToIngredients } from '@trainingai/shared/nutrition/saved-meal-ingredients'
import { ScanSchema } from '@trainingai/shared/nutrition/model-output-schemas'
import type { NutritionScanResult } from '@trainingai/shared/types/nutrition'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000005267', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => ({ getRepository: async () => ({ listFoodItemsByNames: async () => [] }) }))
vi.mock('@/lib/ai/instrument', () => ({
  bytesKey: () => 'k',
  loggedGenerateObject: async (_meta: unknown, run: (s: unknown, settings: object) => Promise<unknown>) => run(undefined, {}),
}))
const model = { reply: {} as unknown, system: '' }
vi.mock('ai', () => ({
  generateObject: vi.fn(async (args: { system: string }) => { model.system = args.system; return { object: model.reply } }),
}))

let POST: (req: Request) => Promise<Response>
beforeAll(async () => { ({ POST } = await import('@/app/api/nutrition/scan/route')) })

type Ing = [name: string, weightG: number, kcal: number, p: number, c: number, f: number, alcohol?: number]
const ingredient = ([name, weightG, caloriesPer100g, proteinPer100g, carbsPer100g, fatPer100g, alcoholPer100g]: Ing) => ({
  name, weightG, caloriesPer100g, proteinPer100g, carbsPer100g, fatPer100g,
  ...(alcoholPer100g === undefined ? {} : { alcoholPer100g }),
})

async function scan(...ings: Ing[]): Promise<NutritionScanResult & { candidates: NutritionScanResult[] }> {
  model.reply = {
    identified: true,
    candidates: [{ name: 'Q5267 meal', brand: null, notes: null, fiberG: 0, sugarG: 0, sodiumMg: 0, satFatG: 0, ingredients: ings.map(ingredient) }],
  }
  const res = await POST(new Request('http://test/api/nutrition/scan', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'made up' }),
  }))
  return res.json()
}

const BEER: Ing = ['Q5267 lager', 375, 40, 0.4, 3.2, 0, 4]
const RUM: Ing = ['Q5267 dark rum', 30, 231, 0, 0, 0, 33]
const COLA: Ing = ['Q5267 cola', 200, 42, 0, 10.6, 0, 0]

/** What an app saves for the single-food path: the `source` from `origin`, then the shared rule. */
const saved = (r: NutritionScanResult) => sanitiseFoodItemNutrition(r, scanOriginToSource(r.origin))

describe('a scanned drink keeps its alcohol calories (#5267)', () => {
  it('asks the scan model for alcohol, per ingredient', async () => {
    await scan(BEER)
    expect(model.system).toContain('alcoholPer100g')
    const ingredients = ScanSchema.shape.candidates.element.shape.ingredients.element
    expect(Object.keys(ingredients.shape)).toContain('alcoholPer100g')
  })

  it('counts a beer at its 150 kcal, not the 54 its protein and carbs come to', async () => {
    const r = await scan(BEER)
    expect(r).toMatchObject({ calories: 150, proteinG: 1.5, carbsG: 12, fatG: 0, servingSizeG: 375 })
    expect(r.ingredients![0]).toMatchObject({ caloriesPer100g: 40, statedEnergy: true })
  })

  it('sends no new key, so nothing downstream meets an ingredient field it does not know', async () => {
    const r = await scan(BEER, COLA)
    expect(JSON.stringify(r)).not.toContain('alcohol')
  })

  it('leaves off `origin`, so an app that has never heard of this stores the food as sent', async () => {
    const r = await scan(BEER)
    expect(r.origin).toBeUndefined()
    expect(r.candidates[0].origin).toBeUndefined()
    expect(saved(r).calories).toBe(150)
  })

  it('keeps the calories through the upload, a later edit and a weight change', async () => {
    const onPhone = saved(await scan(BEER))
    const onServer = sanitiseFoodItemNutrition(onPhone, 'manual')
    expect(onServer.calories).toBe(150)
    expect(sanitiseFoodItemNutrition({ ...onServer, servingSizeG: 750, calories: 300, proteinG: 3, carbsG: 24 }, 'manual').calories).toBe(300)
    const [drink] = (await scan(BEER)).ingredients!
    expect(sumIngredients([{ ...drink, weightG: 750 }]).calories).toBe(300)
  })

  it('keeps them when each ingredient of a mixed drink is logged on its own, from either source', async () => {
    const r = await scan(RUM, COLA)
    expect(r.calories).toBe(153)
    const entries = ingredientsToEntries(r.ingredients!, 1) // the web passes no source: 'ai'
    expect(entries.map(e => [e.calories, e.source])).toEqual([[69, 'manual'], [84, 'ai']])
    for (const e of entries) expect(sanitiseFoodItemNutrition(e, e.source).calories).toBe(e.calories)
  })

  it('logs a single drink at 150 kcal from a path that logs the scan straight away', async () => {
    const [entry] = scanResultToEntries(await scan(BEER), 1)
    expect(entry).toMatchObject({ calories: 150, source: 'manual' })
    const [food] = scanResultToEntries(await scan(['Q5267 toast', 80, 260, 9, 47, 3.5]), 1)
    expect(food.source).toBe('ai')
  })

  it('keeps them in My foods and in a meal plan', async () => {
    const r = await scan(BEER)
    const food = { ...saved(r), name: 'Q5267 lager', source: scanOriginToSource(r.origin) }
    const [planned] = savedMealToIngredients({ servings: 1, items: [{ quantityMultiplier: 1, foodItem: food }] } as never)
    expect(sumIngredients([planned]).calories).toBe(150)
    expect(planIngredientSource(planned)).toBe('manual')
    expect(planIngredientSource(r.ingredients![0])).toBe('manual')
  })

  it('works the calories out itself, at 7 kcal a gram, when the model\'s own figure does not fit', async () => {
    // 3.2 g carbs and 0.4 g protein are 14.4 kcal, 4 g alcohol 28: 42.4 per 100 g.
    for (const invented of [0, 900]) {
      const r = await scan(['Q5267 lager', 375, invented, 0.4, 3.2, 0, 4])
      expect(r.calories).toBe(158)
    }
  })

  it('caps an impossible alcohol figure, so it cannot carry invented calories through', async () => {
    const r = await scan(['Q5267 spirit', 100, 1000, 0, 0, 0, 1000])
    expect(r.calories).toBe(490) // 70 g × 7
    // Never more alcohol than the macros leave room for in 100 g.
    const packed = await scan(['Q5267 syrup', 100, 700, 0, 80, 0, 60])
    expect(packed.calories).toBe(460) // 80 × 4 + 20 × 7
  })

  it('stores a drink the repair would not cut as before, under its origin', async () => {
    const r = await scan(['Q5267 light shandy', 300, 30, 0, 6, 0, 1])
    expect(r.origin).toBe('text')
    expect(r.calories).toBe(90)
  })

  it('checks the other foods of a drink\'s meal one by one, as each would be saved', async () => {
    const r = await scan(['Q5267 steak', 200, 900, 26, 0, 16, 0], ['Q5267 red wine', 150, 85, 0, 2.6, 0, 10.5])
    expect(r.ingredients![0].caloriesPer100g).toBe(248) // 26 × 4 + 16 × 9
    expect(r.ingredients![0].statedEnergy).toBeUndefined()
    expect(r.calories).toBe(624) // 496 + 128
  })
})

/**
 * Made-up replies with no alcohol. The figures below are what the route answered before this change
 * (the same table passes on the commit before it), with the key absent and with it at zero.
 */
const FOODS: [label: string, ings: Ing[], totals: [number, number, number, number, number]][] = [
  ['a plain food', [['Q5267 toast', 80, 260, 9, 47, 3.5]], [208, 7.2, 37.6, 2.8, 80]],
  ['invented calories', [['Q5267 salad', 100, 900, 3, 8, 2]], [62, 3, 8, 2, 100]],
  ['no calories stated', [['Q5267 soup', 250, 0, 4, 6, 2]], [145, 10, 15, 5, 250]],
  ['fibre within the limit', [['Q5267 bran', 50, 250, 14, 60, 4]], [125, 7, 30, 2, 50]],
  ['parts that only pass together', [['Q5267 rice', 200, 130, 3, 28, 0], ['Q5267 leaves', 20, 100, 1, 2, 0]], [280, 6.2, 56.4, 0, 220]],
]

describe('a reply without alcohol gives the numbers it gave before (#5267)', () => {
  it.each(FOODS)('%s', async (_label, ings, [calories, proteinG, carbsG, fatG, servingSizeG]) => {
    for (const alcohol of [undefined, 0]) {
      const r = await scan(...ings.map(([name, g, kcal, p, c, f]): Ing => [name, g, kcal, p, c, f, alcohol]))
      expect(r).toMatchObject({ calories, proteinG, carbsG, fatG, servingSizeG, origin: 'text' })
      expect(r.ingredients!.map(i => [i.caloriesPer100g, i.statedEnergy])).toEqual(ings.map(i => [i[2], undefined]))
    }
  })
})
