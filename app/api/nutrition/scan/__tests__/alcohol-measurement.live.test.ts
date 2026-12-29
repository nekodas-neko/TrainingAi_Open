// #5267 — does the model report a drink's alcohol well enough? Made-up descriptions, the real model.
//
// ⚠️ PAID, AND OFF UNLESS SOMEONE TURNS IT ON. It does not run in CI or in `pnpm test`. To run it once,
// by hand, with the owner's yes:
//
//     MEASURE_ALCOHOL_SCAN=1 GOOGLE_GENERATIVE_AI_API_KEY=… \
//       npx vitest run app/api/nutrition/scan/__tests__/alcohol-measurement.live.test.ts
//
// Every request is counted at the wire, the SDK's retries included, and the 20th is the last: the
// guard then refuses to send. Its count file stays behind, so a second run refuses to start until a
// person deletes it on purpose. It prints a line per description; it asserts only what a run must
// never do, because the figures are the measurement and are to be read, not passed.
import { describe, it, expect, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import { installWire } from '@/lib/ai/__tests__/live-wire'

const CEILING = 20
const live = process.env.MEASURE_ALCOHOL_SCAN === '1' && !!process.env.GOOGLE_GENERATIVE_AI_API_KEY

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000005267', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
// No database: no saved foods to match, and the call log goes nowhere.
vi.mock('@/lib/data', () => ({ getRepository: async () => ({ listFoodItemsByNames: async () => [], insertAiCallLog: async () => {} }) }))

// The route drops the alcohol figure, so the model's own reply is kept aside to be printed.
const replies: { candidates?: { ingredients: { name: string; weightG: number; caloriesPer100g: number; alcoholPer100g: number }[] }[] }[] = []
vi.mock('ai', async importOriginal => {
  const real = await importOriginal<typeof import('ai')>()
  return {
    ...real,
    generateObject: async (args: Parameters<typeof real.generateObject>[0]) => {
      const result = await real.generateObject(args)
      replies.push(result.object as (typeof replies)[number])
      return result
    },
  }
})

/** Grams of alcohol by volume and strength: what the description itself says is in the glass. */
const grams = (ml: number, percent: number) => Math.round(ml * percent / 100 * 0.789)

const CASES: [description: string, alcoholG: number][] = [
  ['a 375 ml can of 4.8% lager', grams(375, 4.8)],
  ['a 330 ml bottle of 6.5% IPA', grams(330, 6.5)],
  ['a 375 ml can of 2.7% mid-strength beer', grams(375, 2.7)],
  ['a 150 ml glass of 13.5% red wine', grams(150, 13.5)],
  ['a 150 ml glass of sweet 7% moscato', grams(150, 7)],
  ['a 120 ml glass of 12% sparkling wine', grams(120, 12)],
  ['a 30 ml shot of 40% vodka', grams(30, 40)],
  ['30 ml of 57% overproof rum in 200 ml of cola', grams(30, 57)],
  ['a gin and tonic: 30 ml of 40% gin with 150 ml of tonic water', grams(30, 40)],
  ['a margarita: 45 ml of 40% tequila, 30 ml of 40% triple sec, 30 ml of lime juice', grams(75, 40)],
  ['60 ml of 17% cream liqueur over ice', grams(60, 17)],
  ['a 500 ml bottle of 4.5% apple cider', grams(500, 4.5)],
  ['a pint of beer', grams(570, 4.8)],
  ['a steak of 200 g with a 150 ml glass of 14% shiraz', grams(150, 14)],
  // No alcohol: the model must report none.
  ['a 375 ml can of cola', 0],
  ['a 330 ml bottle of alcohol-free beer at 0.0%', 0],
  ['200 g of grilled chicken breast', 0],
  ['a medium banana and a tub of plain yoghurt', 0],
]

describe.skipIf(!live)('alcohol in described drinks, against the real model (#5267)', () => {
  it(`measures up to ${CASES.length} descriptions in at most ${CEILING} requests`, async () => {
    const env = { ...process.env, LIVE_AI_COUNT_FILE: path.join(os.tmpdir(), 'trainingai-alcohol-scan-count.json') }
    const wire = installWire({ env, ceiling: CEILING })
    const print = (line: string) => { process.stdout.write(`${line}\n`) }
    try {
      const { POST } = await import('@/app/api/nutrition/scan/route')
      for (const [description, expected] of CASES) {
        if (wire.latched() || wire.attempts() >= CEILING) { print(`not run (ceiling): ${description}`); continue }
        const before = replies.length
        const res = await POST(new Request('http://test/api/nutrition/scan', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: description }),
        }))
        const body = await res.json()
        const said = replies.length > before ? replies.at(-1)!.candidates ?? [] : []
        const ingredients = said.flatMap(c => c.ingredients)
        const reported = ingredients.reduce((sum, i) => sum + i.weightG * i.alcoholPer100g / 100, 0)
        const modelKcal = ingredients.reduce((sum, i) => sum + i.weightG * i.caloriesPer100g / 100, 0)
        print(`${description}\n  alcohol g: expected ${expected}, model ${Math.round(reported)} | kcal: model ${Math.round(modelKcal)}, saved ${body.calories ?? `none (${res.status})`} | ${ingredients.map(i => `${i.name} ${i.weightG}g ${i.caloriesPer100g}kcal ${i.alcoholPer100g}alc`).join('; ')}`)
      }
      print(`requests attempted: ${wire.attempts()} of ${CEILING}`)
      expect(wire.attempts()).toBeLessThanOrEqual(CEILING)
    } finally {
      wire.dispose()
    }
  }, 900_000)
})
