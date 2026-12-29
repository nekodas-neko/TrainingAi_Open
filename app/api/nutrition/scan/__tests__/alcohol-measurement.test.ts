// #5267 — does the model report a drink's alcohol well enough? Made-up descriptions, the real model.
//
// ⚠️ THE REAL RUN IS PAID, AND OFF UNLESS SOMEONE TURNS IT ON. In CI and `pnpm test` only the check of
// the script runs, with a made-up key and a fake `fetch`. To measure, once, by hand, with the owner's yes:
//
//     MEASURE_ALCOHOL_SCAN=1 GOOGLE_GENERATIVE_AI_API_KEY=… \
//       npx vitest run app/api/nutrition/scan/__tests__/alcohol-measurement.test.ts
//
// Every request is counted at the wire, the SDK's retries included, and the 20th is the last: the guard
// then refuses to send. Its count file stays behind, so a second run refuses to start until a person
// deletes it on purpose. It prints a line per description, then a count, and fails unless all pass.
import { describe, it, expect, vi, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { installWire } from '@/lib/ai/__tests__/live-wire'
import { text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { ingredientsToEntries, scanOriginToSource } from '@trainingai/shared/nutrition/food-source'
import { sanitiseFoodItemNutrition, sumIngredients } from '@trainingai/shared/nutrition/scan-totals'
import { savedMealToIngredients } from '@trainingai/shared/nutrition/saved-meal-ingredients'
import type { NutritionScanResult } from '@trainingai/shared/types/nutrition'

const CEILING = 20
const live = process.env.MEASURE_ALCOHOL_SCAN === '1' && !!process.env.GOOGLE_GENERATIVE_AI_API_KEY

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000005267', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
// No database: no saved foods to match; the call log and any error report go nowhere.
vi.mock('@/lib/data', () => {
  const repo = async () => ({ listFoodItemsByNames: async () => [], insertAiCallLog: async () => {}, insertErrorEvent: async () => {} })
  return { getRepository: repo, getRepositoryAsync: repo }
})

interface ModelReply { candidates: { ingredients: { name: string; weightG: number; caloriesPer100g: number; alcoholPer100g: number }[] }[] }
// The route drops the alcohol figure, so the model's own reply is kept aside.
const replies: ModelReply[] = []
vi.mock('ai', async importOriginal => {
  const real = await importOriginal<typeof import('ai')>()
  return {
    ...real,
    generateObject: async (args: Parameters<typeof real.generateObject>[0]) => {
      const result = await real.generateObject(args)
      replies.push(result.object as ModelReply)
      return result
    },
  }
})

interface Case { description: string; alcoholG: number; kcal: [low: number, high: number] }

/** Grams of alcohol by volume and strength: what the description itself says is in the glass. */
const grams = (ml: number, percent: number) => Math.round(ml * percent / 100 * 0.789 * 10) / 10

// The calorie ranges were written before any reply was seen. Each is 7 kcal × the alcohol above, plus
// the usual sugar, carbs, protein and fat of that drink or food, then widened by about 15% each way.
const CASES: Case[] = [
  // 14.2 g alcohol = 99; 8–15 g carbs and protein = 32–60; 131–159.
  { description: 'a 375 ml can of 4.8% lager', alcoholG: grams(375, 4.8), kcal: [115, 180] },
  // 16.9 g = 118; an IPA's 12–22 g = 48–88; 166–206.
  { description: 'a 330 ml bottle of 6.5% IPA', alcoholG: grams(330, 6.5), kcal: [140, 240] },
  // 8.0 g = 56; 8–15 g = 32–60; 88–116.
  { description: 'a 375 ml can of 2.7% mid-strength beer', alcoholG: grams(375, 2.7), kcal: [75, 140] },
  // 16.0 g = 112; a dry red's 3–5 g = 12–20; 124–132.
  { description: 'a 150 ml glass of 13.5% red wine', alcoholG: grams(150, 13.5), kcal: [105, 155] },
  // 8.3 g = 58; a sweet wine's 9–18 g sugar = 36–72; 94–130.
  { description: 'a 150 ml glass of sweet 7% moscato', alcoholG: grams(150, 7), kcal: [80, 150] },
  // 11.4 g = 80; 1–5 g = 4–20; 84–100.
  { description: 'a 120 ml glass of 12% sparkling wine', alcoholG: grams(120, 12), kcal: [70, 120] },
  // 9.5 g = 66; nothing else.
  { description: 'a 30 ml shot of 40% vodka', alcoholG: grams(30, 40), kcal: [55, 80] },
  // 13.5 g = 94; 200 ml cola is about 21 g sugar = 84; 178.
  { description: '30 ml of 57% overproof rum in 200 ml of cola', alcoholG: grams(30, 57), kcal: [150, 210] },
  // 9.5 g = 66; tonic's 12–14 g sugar = 48–56; 114–122.
  { description: 'a gin and tonic: 30 ml of 40% gin with 150 ml of tonic water', alcoholG: grams(30, 40), kcal: [90, 145] },
  // 23.7 g = 166; triple sec and lime 10–13 g sugar = 40–52; 206–218.
  { description: 'a margarita: 45 ml of 40% tequila, 30 ml of 40% triple sec, 30 ml of lime juice', alcoholG: grams(75, 40), kcal: [175, 260] },
  // 8.0 g = 56; about 8 g fat = 72 and 12 g sugar = 48; 176.
  { description: '60 ml of 17% cream liqueur over ice', alcoholG: grams(60, 17), kcal: [145, 225] },
  // 17.8 g = 124; a cider's 15–40 g sugar = 60–160; 184–284.
  { description: 'a 500 ml bottle of 4.5% apple cider', alcoholG: grams(500, 4.5), kcal: [160, 320] },
  // A 570 ml pint (the scan is told Australia): 21.6 g = 151; 12–22 g = 48–88; 199–239. Wider, for pint sizes.
  { description: 'a pint of beer', alcoholG: grams(570, 4.8), kcal: [150, 280] },
  // Steak 200 g cooked = 360–560; wine 16.6 g = 116 plus 4 g carbs = 16; 492–692.
  { description: 'a steak of 200 g with a 150 ml glass of 14% shiraz', alcoholG: grams(150, 14), kcal: [430, 780] },
  // No alcohol: the model must report none. Cola is 39–42 g sugar.
  { description: 'a 375 ml can of cola', alcoholG: 0, kcal: [135, 185] },
  // Alcohol-free beer is 12–30 kcal per 100 ml.
  { description: 'a 330 ml bottle of alcohol-free beer at 0.0%', alcoholG: 0, kcal: [35, 120] },
  // Cooked chicken breast is 110–180 kcal per 100 g.
  { description: '200 g of grilled chicken breast', alcoholG: 0, kcal: [220, 370] },
  // A banana is 90–120; a 150–200 g tub of plain yoghurt 90–220.
  { description: 'a medium banana and a tub of plain yoghurt', alcoholG: 0, kcal: [170, 350] },
]

/** What the apps would store for this answer, and what a saved meal made of it would total. */
function stored(body: NutritionScanResult): { sources: string[]; savedMealKcal: number } {
  const source = scanOriginToSource(body.origin)
  const ingredients = body.ingredients ?? []
  const foods = ingredients.length > 1
    ? ingredientsToEntries(ingredients, 1, source).map(e => ({ ...sanitiseFoodItemNutrition(e, e.source), name: e.name, source: e.source }))
    : [{ ...sanitiseFoodItemNutrition(body, source), source }]
  const items = foods.map(foodItem => ({ quantityMultiplier: 1, foodItem }))
  return {
    sources: foods.map(f => f.source),
    savedMealKcal: sumIngredients(savedMealToIngredients({ servings: 1, items } as never)).calories,
  }
}

async function measure(cases: Case[], wire: ReturnType<typeof installWire>, print: (line: string) => void): Promise<number> {
  // The app's daily AI count writes to whatever DATABASE_URL names. A measurement writes nowhere.
  delete process.env.DATABASE_URL
  const { POST } = await import('@/app/api/nutrition/scan/route')
  let passes = 0
  for (const [n, c] of cases.entries()) {
    const label = `${n + 1}/${cases.length} ${c.description}`
    if (wire.latched() || wire.attempts() >= CEILING) { print(`FAIL ${label}\n  not run: the ceiling was reached`); continue }
    try {
      const before = replies.length
      const res = await POST(new Request('http://test/api/nutrition/scan', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: c.description }),
      }))
      const body = await res.json() as NutritionScanResult
      // The first candidate on both sides: the answer's top level is that one.
      const said = replies.length > before ? replies.at(-1)!.candidates[0]?.ingredients ?? [] : []
      const reported = said.reduce((sum, i) => sum + i.weightG * i.alcoholPer100g / 100, 0)
      const wrong: string[] = []
      if (res.status !== 200 || typeof body.calories !== 'number') wrong.push(`no answer (status ${res.status})`)
      else {
        if (c.alcoholG === 0 && !said.every(i => i.alcoholPer100g === 0)) wrong.push('alcohol reported in food without any')
        if (c.alcoholG > 0 && Math.abs(reported - c.alcoholG) > Math.max(3, c.alcoholG * 0.3)) wrong.push('alcohol grams off')
        if (body.calories < c.kcal[0] || body.calories > c.kcal[1]) wrong.push('calories outside the range')
        // A cider's and a steak meal's range can also be met with the alcohol left out.
        if (c.alcoholG > 0 && !body.ingredients?.some(i => i.statedEnergy)) wrong.push('alcohol not counted')
      }
      const kept = typeof body.calories === 'number' ? stored(body) : null
      if (wrong.length === 0) passes++
      print([
        `${wrong.length === 0 ? 'PASS' : 'FAIL'} ${label}${wrong.length ? ` — ${wrong.join(', ')}` : ''}`,
        `  alcohol g: expected ${c.alcoholG}, model ${Math.round(reported * 10) / 10} | kcal: ${body.calories ?? 'none'}, range ${c.kcal.join('–')}`,
        `  stored as ${kept?.sources.join(', ') ?? 'nothing'}, saved meal ${kept?.savedMealKcal ?? 'none'} kcal`,
        `  model: ${said.map(i => `${i.name} ${i.weightG} g, ${i.caloriesPer100g} kcal, ${i.alcoholPer100g} alc`).join('; ') || 'no reply read'}`,
      ].join('\n'))
    } catch (e) {
      print(`FAIL ${label}\n  ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  print(`${passes} of ${cases.length} passed; ${wire.attempts()} of ${CEILING} requests attempted`)
  return passes
}

const print = (line: string) => { process.stdout.write(`${line}\n`) }

describe.skipIf(!live)('alcohol in described drinks, against the real model (#5267)', () => {
  it(`passes all ${CASES.length} descriptions in at most ${CEILING} requests`, async () => {
    const env = { ...process.env, LIVE_AI_COUNT_FILE: path.join(os.tmpdir(), 'trainingai-alcohol-scan-count.json') }
    const wire = installWire({ env, ceiling: CEILING })
    try {
      const passes = await measure(CASES, wire, print)
      expect(wire.attempts()).toBeLessThanOrEqual(CEILING)
      expect(passes).toBe(CASES.length)
    } finally {
      wire.dispose()
    }
  }, 900_000)
})

describe.skipIf(live)('the measurement script itself, with a made-up key and a fake fetch', () => {
  const countFile = path.join(os.tmpdir(), `alcohol-scan-selftest-${process.pid}.json`)
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    fs.rmSync(countFile, { force: true })
  })

  it('goes on past a 500, an unreadable reply and a 400, and passes a good one', async () => {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'made-up-key')
    vi.stubEnv('DATABASE_URL', 'postgresql://nobody@db.invalid:5432/never')
    const beer = {
      identified: true,
      candidates: [{
        name: 'Lager', brand: null, notes: null, fiberG: 0, sugarG: 0, sodiumMg: 0, satFatG: 0,
        ingredients: [{ name: 'Q5267 lager', weightG: 375, caloriesPer100g: 40, proteinPer100g: 0.4, carbsPer100g: 3.2, fatPer100g: 0, alcoholPer100g: 3.8 }],
      }],
    }
    // The right grams, but calories from the carbs and protein alone.
    const uncounted = { ...beer, candidates: [{ ...beer.candidates[0], ingredients: [{ ...beer.candidates[0].ingredients[0], caloriesPer100g: 14 }] }] }
    const failed = (status: number) => new Response(JSON.stringify({ error: { code: status, message: 'made up', status: 'X' } }), { status })
    const answered = (value: unknown) => new Response(JSON.stringify(text(value).json), { status: 200, headers: { 'Content-Type': 'application/json' } })
    // In order. A 500 and an unreadable reply are each asked a second time; a 400 is not.
    const script = [failed(500), failed(500), answered('not json'), answered('not json'), failed(400), answered(beer), answered(uncounted)]
    const fake = vi.fn(async (_url: unknown) => script.shift() ?? failed(400))
    vi.stubGlobal('fetch', fake)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const wire = installWire({ env: { LIVE_AI_COUNT_FILE: countFile }, ceiling: CEILING })
    const lines: string[] = []
    try {
      const cases: Case[] = ['a 500', 'unreadable', 'a 400', 'passes'].map(description => ({ ...CASES[0], description }))
      cases.push({ ...CASES[0], description: 'left out', kcal: [1, 1000] })
      expect(await measure(cases, wire, l => lines.push(l))).toBe(1)
    } finally {
      wire.dispose()
    }
    expect(process.env.DATABASE_URL).toBeUndefined()
    expect(fake).toHaveBeenCalledTimes(7)
    expect(lines.map(l => l.split('\n')[0])).toEqual([
      'FAIL 1/5 a 500 — no answer (status 502)',
      'FAIL 2/5 unreadable — no answer (status 502)',
      'FAIL 3/5 a 400 — no answer (status 502)',
      'PASS 4/5 passes',
      'FAIL 5/5 left out — alcohol not counted',
      '1 of 5 passed; 7 of 20 requests attempted',
    ])
    expect(lines[3]).toContain('stored as manual, saved meal 150 kcal')
  }, 60_000)
})
