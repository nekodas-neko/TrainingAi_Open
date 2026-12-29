// #5267 — a drink that is photographed or described keeps its alcohol's calories. The model is a
// made-up reply; every food, drink and figure here is invented.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import {
  sanitiseFoodItemNutrition, sanitiseNutrition, sanitiseScanMeal, settleAlcohol, sumIngredients, type ScannedIngredient,
} from '@trainingai/shared/nutrition/scan-totals'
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
    expect(r.origin).toBe('text')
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

  it('saves a drink whose calories leave the alcohol out as it did before', async () => {
    // 3.2 g carbs and 0.4 g protein are 14.4 kcal; the model says 14 and also says 4 g of alcohol.
    const r = await scan(['Q5267 lager', 375, 14, 0.4, 3.2, 0, 4])
    expect(r).toMatchObject({ calories: 53, origin: 'text' })
    expect(r.ingredients![0].statedEnergy).toBeUndefined()
  })

  it.each([
    ['a cola said to be 30 g alcohol', ['Q5267 cola', 375, 42, 0, 10.6, 0, 30], 158],
    ['a banana from the reference table, the same', ['banana', 120, 89, 1.1, 22.8, 0.3, 30], 107],
    ['plain water', ['Q5267 water', 500, 0, 0, 0, 0, 30], 0],
    ['an alcohol-free beer said to be 4 g', ['Q5267 zero beer', 330, 20, 0.3, 4.5, 0, 4], 66],
    ['invented calories beside an impossible alcohol figure', ['Q5267 spirit', 100, 1000, 0, 0, 0, 1000], 0],
  ] as [string, Ing, number][])('never adds calories for an invented alcohol figure: %s', async (_label, ing, calories) => {
    const r = await scan(ing)
    expect(r.calories).toBe(calories)
    expect(r.ingredients![0].statedEnergy).toBeUndefined()
    expect(r.origin).toBe('text')
  })

  it('counts no alcohol the model did not already count: 500 made-up ingredients', () => {
    const next = random(5267)
    for (let i = 0; i < 500; i++) {
      const ing = madeUp(next, 1000)
      const { alcoholPer100g: _claimed, ...plain } = ing
      const [settled] = settleAlcohol([ing])
      // The model's figure is never rewritten upwards: the total is today's, or the model's own.
      expect(settled.caloriesPer100g).toBe(ing.caloriesPer100g)
      expect(sumIngredients([settled]).calories).toBeLessThanOrEqual(
        Math.max(sumIngredients([plain]).calories, Math.round(ing.caloriesPer100g * ing.weightG / 100)))
    }
  })

  it('believes no more than 70 g of alcohol in 100 g, nor more than the macros leave room for', () => {
    const counted = (ing: Ing) => settleAlcohol([ingredient(ing)])[0].statedEnergy === true
    expect(counted(['Q5267 spirit', 100, 490, 0, 0, 0, 1000])).toBe(true) // 70 × 7
    expect(counted(['Q5267 syrup', 100, 460, 0, 80, 0, 60])).toBe(true) // 80 × 4 + 20 × 7
    expect(counted(['Q5267 syrup', 100, 740, 0, 80, 0, 60])).toBe(false)
  })

  it('stores a drink the repair would not cut as before, under its origin', async () => {
    const r = await scan(['Q5267 light shandy', 300, 30, 0, 6, 0, 1])
    expect(r.origin).toBe('text')
    expect(r.calories).toBe(90)
  })

  it('keeps the food in a drink\'s meal pooled, as a meal without the drink is', async () => {
    // The sauce's own figure is far off its macros; with the rice it is within the limit.
    const curry: Ing[] = [['Q5267 rice', 300, 130, 3, 28, 0], ['Q5267 sauce', 100, 190, 4, 6, 5]]
    const alone = await scan(...curry)
    const withTrace = await scan(...curry, ['Q5267 vanilla', 4, 288, 0, 13, 0, 35])
    expect(alone.calories).toBe(580)
    expect(withTrace.calories).toBe(580 + 12)
    expect(withTrace.ingredients!.slice(0, 2)).toEqual(alone.ingredients)
  })

  it('stores only the drink of a mixed meal as manual', async () => {
    const r = await scan(['Q5267 steak', 200, 250, 26, 0, 16], ['Q5267 red wine', 150, 85, 0, 2.6, 0, 10.5])
    expect(r.origin).toBe('text')
    const entries = ingredientsToEntries(r.ingredients!, 1, scanOriginToSource(r.origin))
    expect(entries.map(e => [e.calories, e.source])).toEqual([[500, 'ai'], [128, 'manual']])
  })

  it('keeps a sweet cider the save would pass and a saved meal would cut', async () => {
    // 250 kcal on 160 kcal of carbs: 36% off the stated figure, 56% off the macros.
    const r = await scan(['Q5267 sweet cider', 500, 50, 0, 8, 0, 4])
    expect(r.calories).toBe(250)
    expect(r.origin).toBeUndefined()
    const food = { ...saved(r), name: 'Q5267 sweet cider', source: scanOriginToSource(r.origin) }
    const meal = savedMealToIngredients({ servings: 1, items: [{ quantityMultiplier: 1, foodItem: food }] } as never)
    expect(sumIngredients(meal).calories).toBe(250)
    const [planned] = r.ingredients!
    expect(planIngredientSource(planned)).toBe('manual')
    const [entry] = ingredientsToEntries([planned], 1)
    expect(entry.source).toBe('manual')
  })
})

describe('the food beside a drink totals as it does alone (#5267)', () => {
  it('500 made-up meals', () => {
    const next = random(8267)
    for (let i = 0; i < 500; i++) {
      // Small enough that the meal stays under the 3000 kcal cap.
      const food = Array.from({ length: 1 + Math.floor(next() * 4) }, () => madeUp(next, 0, 60))
      const drink: ScannedIngredient = {
        name: 'Q5267 drink', weightG: 20 + Math.round(next() * 300), caloriesPer100g: 0,
        proteinPer100g: 0, carbsPer100g: Math.round(next() * 10), fatPer100g: 0, alcoholPer100g: 4 + Math.round(next() * 30),
      }
      drink.caloriesPer100g = drink.carbsPer100g * 4 + drink.alcoholPer100g! * 7
      const meal = settleAlcohol([...food, drink])
      const poured = sumIngredients(meal.slice(-1)).calories
      // What `main` computes for the food alone: the pooled sum, then the repair.
      const before = sanitiseNutrition({ ...sumIngredients(settleAlcohol(food)), confidence: 'high' }).calories!
      expect(sanitiseScanMeal({ confidence: 'high' }, meal).calories).toBe(before + poured)
      expect(ingredientsToEntries(meal, 1).slice(0, -1)).toEqual(ingredientsToEntries(food, 1))
    }
  })
})

/** A repeatable stream of numbers in [0, 1). */
function random(seed: number): () => number {
  return () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 }
}

/** Any ingredient a model might send: calories and macros need not agree. */
function madeUp(next: () => number, maxAlcohol: number, maxWeightG = 500): ScannedIngredient {
  return {
    name: 'Q5267 thing', weightG: Math.round(next() * maxWeightG), caloriesPer100g: Math.round(next() * 900),
    proteinPer100g: Math.round(next() * 30), carbsPer100g: Math.round(next() * 60), fatPer100g: Math.round(next() * 30),
    ...(maxAlcohol ? { alcoholPer100g: Math.round(next() * maxAlcohol) } : {}),
  }
}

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
