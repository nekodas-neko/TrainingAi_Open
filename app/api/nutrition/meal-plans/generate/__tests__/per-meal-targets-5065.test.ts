// #5065: the whole-day prompt gave the day's totals only, so the model could not know what any one
// meal had to come to, and was told that a fattier cut was one choice of fat source among others.
// No model is called: `ai` is mocked and the prompt is read from the call.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'

const USER = '00000000-0000-4000-8000-000000005065'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/ai/instrument', () => ({
  contentKey: (...parts: unknown[]) => parts.join('|'),
  loggedGenerateObject: async (_meta: unknown, run: () => Promise<unknown>) => run(),
}))

const model = { prompts: [] as string[] }
vi.mock('ai', () => ({
  generateObject: vi.fn(async (opts: { prompt: string }) => {
    model.prompts.push(opts.prompt)
    return { object: { planName: 'Test plan', restDayAdjustment: '', meals: [] } }
  }),
}))
vi.mock('@/lib/nutrition/meal-top-up', () => ({ scaleWithTopUp: async (ingredients: unknown[]) => ingredients }))
vi.mock('@/lib/health/energy-balance-service', () => ({
  computeEnergyBalance: async () => ({
    target: { recommendedKcal: 2000 },
    balance: { restingBaseKcal: 2000, activeKcal: 0, targetNetKcal: 0 },
  }),
}))

const PINNED = '00000000-0000-4000-8000-0000000000a1'
const repo = {
  getNutritionTargets: vi.fn(async (): Promise<unknown> => ({ calories: 2000, proteinG: 150, carbsG: 200, fatG: 67 })),
  listUserDietaryRestrictions: vi.fn(async () => []),
  getMostRecentConfirmedWeightKg: vi.fn(async () => 72),
  listSavedMeals: vi.fn(async () => [] as unknown[]),
  listMealTypes: vi.fn(async () => [] as unknown[]),
  listFoodItemsByNames: vi.fn(async () => []),
}
vi.mock('@/lib/data', () => ({ getRepository: async () => repo, getRepositoryAsync: async () => repo }))

type Meal = { position: number; source: string; targetCalories: number; targetProteinG: number; targetCarbsG: number; targetFatG: number }
type Plan = { variants: { dayType: string; meals: Meal[] }[] }

let POST: (req: Request) => Promise<Response>
beforeAll(async () => { ({ POST } = await import('@/app/api/nutrition/meal-plans/generate/route')) })

beforeEach(() => {
  model.prompts = []
  repo.getNutritionTargets.mockResolvedValue({ calories: 2000, proteinG: 150, carbsG: 200, fatG: 67 })
  repo.listSavedMeals.mockResolvedValue([])
})

async function generate(body: Record<string, unknown>): Promise<{ plan: Plan; prompt: string }> {
  const res = await POST(new Request('http://x/api/nutrition/meal-plans/generate', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }))
  expect(res.status).toBe(200)
  expect(model.prompts).toHaveLength(1)
  return { plan: await res.json(), prompt: model.prompts[0] }
}

const mealLines = (prompt: string) => prompt.split('\n').filter(l => /^- Meal \d/.test(l))
const numbers = (line: string) => {
  const m = /: ([\d.]+) kcal, ([\d.]+)g protein, ([\d.]+)g carbs, ([\d.]+)g fat\.$/.exec(line)
  return m ? m.slice(1).map(Number) : null
}
const targetsOf = (m: Meal) => [m.targetCalories, m.targetProteinG, m.targetCarbsG, m.targetFatG]
const count = (text: string, part: string) => text.split(part).length - 1
const FAT_RULE = "A fattier cut of meat or fish IS that meal's fat: put no oil or other added fat on top of it."
const LEAN_RULE = 'A lean main still gets its own fat source'

function expectListed(prompt: string, asked: Meal[]) {
  const lines = mealLines(prompt)
  expect(lines).toHaveLength(asked.length)
  lines.forEach((line, i) => {
    expect(line.startsWith(`- Meal ${i + 1}, at about `)).toBe(true)
    expect(numbers(line)).toEqual(targetsOf(asked[i]))
  })
  expect(count(prompt, FAT_RULE)).toBe(1)
  expect(count(prompt, LEAN_RULE)).toBe(1)
  expect(prompt).not.toContain('or a fattier cut of protein')
}

describe('each meal\'s targets reach the model when it writes a whole day', () => {
  it.each([1, 3, 6])('%i meals: one line each, with the numbers the plan is measured against', async mealCount => {
    const { plan, prompt } = await generate({ mealCount, trainingTime: '17:00' })
    expectListed(prompt, plan.variants[0].meals)
  })

  it('a training and rest split sends the training day, and says so', async () => {
    const { plan, prompt } = await generate({ mealCount: 3, trainingTime: '17:00', splitTrainingRest: true })
    expect(plan.variants.map(v => v.dayType)).toEqual(['training', 'rest'])
    expectListed(prompt, plan.variants[0].meals)
    expect(count(prompt, 'own targets on a training day')).toBe(1)
    // The rest day is resized in code, so its numbers differ and are not the ones sent.
    expect(plan.variants[1].meals.map(targetsOf)).not.toEqual(plan.variants[0].meals.map(targetsOf))
  })

  it('a pinned meal is not listed, and the list counts from the first meal asked for', async () => {
    repo.listSavedMeals.mockResolvedValue([{
      id: PINNED, name: 'Pinned oats', mealTypeIds: [], servings: 1,
      items: [{ quantityMultiplier: 1, foodItem: { name: 'Oats', brand: null, servingSizeG: 100, calories: 380, proteinG: 13, carbsG: 66, fatG: 7 } }],
    }])
    const { plan, prompt } = await generate({ mealCount: 3, trainingTime: '17:00', keepSavedMealIds: [PINNED] })
    const asked = plan.variants[0].meals.filter(m => m.source === 'ai')
    expect(asked.map(m => m.position)).toEqual([1, 2])
    expectListed(prompt, asked)
  })

  it('a slot the library filled is not listed', async () => {
    const item = (name: string, q: number, kcal: number, p: number, c: number, f: number) =>
      ({ quantityMultiplier: q, foodItem: { name, brand: null, servingSizeG: 100, calories: kcal, proteinG: p, carbsG: c, fatG: f } })
    repo.listSavedMeals.mockResolvedValue([{
      id: PINNED, name: 'Library bowl', mealTypeIds: [], servings: 1,
      items: [item('Whey isolate', 0.5, 400, 100, 0, 0), item('Dextrose', 0.6, 400, 0, 100, 0), item('Olive oil', 0.2, 900, 0, 0, 100)],
    }])
    const { plan, prompt } = await generate({ mealCount: 3, useLibrary: true })
    const asked = plan.variants[0].meals.filter(m => m.source === 'ai')
    expect(asked).toHaveLength(2)
    expectListed(prompt, asked)
  })

  it('no saved macro targets: the derived split is what is sent', async () => {
    repo.getNutritionTargets.mockResolvedValue(null)
    const { plan, prompt } = await generate({ mealCount: 3 })
    expectListed(prompt, plan.variants[0].meals)
  })
})
