// #4502. What each model route sends before any user text of size: the system prompt and the prompt the
// route builds from a small made-up input, in characters, pinned like the Coach's in
// lib/coach/__tests__/prompt-size-4449.test.ts. Each route is run through its real handler with the model
// call stubbed, and the arguments it hands `generateObject` are what is measured. No model is called.
//
// A ceiling makes growth a diff to this file; the floor (the size must be within 5% of the ceiling)
// keeps a ceiling from being set so loosely that growth hides under it.
//
// Where the route cannot build its prompt without the database, the static part is pinned and the test
// says so: the workout plan's signals come from many tables, so only its system prompt and the user
// prompt built from a neutral made-up signals object are measured, not what the real signals add.
import { describe, it, expect, vi, beforeAll } from 'vitest'
import type { SessionPeriodization } from '@trainingai/shared/types/ai-periodization'
import type { PrescriptionSignals } from '@trainingai/shared/ai-periodization/signals'
import { buildSystemPrompt, buildUserPrompt } from '@trainingai/shared/ai-periodization/prompt'

const USER = '00000000-0000-4000-8000-000000450203'

const h = vi.hoisted(() => ({ captured: [] as Array<{ system?: string; prompt?: string }> }))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))
vi.mock('ai', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  generateObject: vi.fn(async (args: { system?: string; prompt?: string; messages?: Array<{ content: unknown }> }) => {
    // The photo scan sends its words as message parts beside the image: count the text, not the image bytes.
    const parts = (args.messages ?? []).flatMap(m => (Array.isArray(m.content) ? m.content : [m.content]))
    const words = parts.map(p => (typeof p === 'string' ? p : (p as { type?: string; text?: string }).type === 'text' ? (p as { text: string }).text : '')).join('')
    h.captured.push({ system: args.system, prompt: (args.prompt ?? '') + words })
    // Not a usable reply: each route's own error path answers, which is not what is measured here.
    throw new Error('stub model: no reply')
  }),
}))
vi.mock('@/lib/ai/instrument', () => ({
  bytesKey: () => 'k',
  contentKey: (...a: unknown[]) => a.join('|'),
  loggedGenerateObject: async (_meta: unknown, run: (signal: AbortSignal, settings: object) => Promise<unknown>) => run(new AbortController().signal, {}),
}))
vi.mock('@/lib/health/energy-balance-service', () => ({
  computeEnergyBalance: async () => ({ balance: { restingBaseKcal: 2200, activeKcal: 0, targetNetKcal: 0 } }),
}))
vi.mock('@/lib/net/safe-fetch', () => ({
  fetchPublicUrl: async () => ({ ok: true, text: '<html><body><h2>Ingredients</h2><ul><li>200g rice</li><li>1 tin beans</li></ul></body></html>', finalUrl: 'https://example.test/r' }),
}))
// The arithmetic top-up would answer first and the model would never be asked: take it out of the way.
vi.mock('@trainingai/shared/nutrition/food-reference/staples', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  planStapleTopUp: () => null,
}))
vi.mock('@/lib/data', () => {
  const library = [
    { id: '1', name: 'Leg Curl', muscles: [{ muscle: 'Hamstrings', role: 'main' }], equipment: ['machine'] },
    { id: '2', name: 'Bench Press', muscles: [{ muscle: 'Chest', role: 'main' }], equipment: ['barbell'] },
  ]
  const repo = new Proxy({
    listExerciseLibrary: async () => library,
    getMostRecentConfirmedWeightKg: async () => 80,
    getNutritionTargets: async () => null,
  } as Record<string, unknown>, {
    // Everything else the routes read comes back empty: no styles, injuries, restrictions or saved meals.
    get: (t, k) => (typeof k !== 'string' || k === 'then' ? undefined : t[k] ?? (async () => [])),
  })
  return { getRepository: async () => repo, getRepositoryAsync: async () => repo }
})

type Sizes = { system: number; prompt: number; total: number }
const sizeOf = (c: { system?: string; prompt?: string }): Sizes => {
  const system = c.system?.length ?? 0
  const prompt = c.prompt?.length ?? 0
  return { system, prompt, total: system + prompt }
}

type Route = { POST: (req: never) => Promise<Response> | Response }
async function call(load: () => Promise<Route>, body: unknown): Promise<Sizes> {
  h.captured = []
  const mod = await load()
  await mod.POST(new Request('http://localhost/api/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as never)
  expect(h.captured, 'the route reached the model call').toHaveLength(1)
  return sizeOf(h.captured[0])
}
const routes = {
  scan: () => import('@/app/api/nutrition/scan/route'),
  plan: () => import('@/app/api/nutrition/meal-plans/generate/route'),
  meal: () => import('@/app/api/nutrition/meal-plans/generate/meal/route'),
  program: () => import('@/app/api/generate-program/route'),
  chat: () => import('@/app/api/builder-chat/route'),
  exercise: () => import('@/app/api/exercises/generate/route'),
}

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const INGREDIENT = { name: 'Rice', weightG: 150, caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3 }
const PROGRAM = {
  name: 'p',
  sessions: [{ name: 'Pull', icon: 'dumbbell', exercises: [{ name: 'Leg Curl', exerciseRole: 'accessory', mainMuscles: ['Hamstrings'], secondaryMuscles: [] }] }],
}
const SIGNALS: PrescriptionSignals = {
  trainingGoal: 'strength', autoApplyPrescriptions: false, effectiveTimeBudgetMin: 60, exercises: [], phase: 'accumulation',
  sessionsInPhase: 2, hoursSinceLastSession: 48, consecutiveSessionDaysOfThisType: 0, soreMusclesInSession: [], recentlyTrainedMusclesInSession: [],
  selfReportedSick: false, sleepScoreTrend: null, tempZ: null, trainingLoadOts: null, trainingLoadHigh: null, resilienceLevel: null,
  soreMusclesOutOfSession: [], sorenessLogDate: 'none', activeInjuredMusclesInSession: [], morningCheckin: null, rpeTrend: null,
  repCompletionRate: null, weeklyTargets: {}, weeklyLogged: {}, volumeBudgetPerMuscleGroup: {}, acwr: null, sleepTrend: null, hrvTrend: null,
  spo2Trend: null, illness: null, externalReadiness: null, confidenceTier: 1, confidence: 0.5, confidenceReasons: [],
}

const MEASURED: Record<string, () => Promise<Sizes>> = {
  'scan, photo': () => call(routes.scan, { image: PNG_1PX, mimeType: 'image/png' }),
  'scan, web page': () => call(routes.scan, { url: 'https://example.test/r' }),
  'scan, typed text': () => call(routes.scan, { text: '200g cooked rice with beans' }),
  'meal plan': () => call(routes.plan, { mealCount: 3, trainingTime: '17:00' }),
  'one meal': () => call(routes.meal, { targetCalories: 600, targetProteinG: 40, targetCarbsG: 70, targetFatG: 15 }),
  'one meal, rewrite': () => call(routes.meal, {
    targetCalories: 600, targetProteinG: 40, targetCarbsG: 70, targetFatG: 15,
    instruction: 'swap the rice for potato', currentMeal: { name: 'Rice bowl', ingredients: [INGREDIENT] },
  }),
  'top-up': async () => {
    h.captured = []
    const { scaleWithTopUp } = await import('@/lib/nutrition/meal-top-up')
    await scaleWithTopUp([INGREDIENT], { calories: 600, proteinG: 60, carbsG: 40, fatG: 10 }, { userId: USER, mealName: 'Rice bowl', allergies: [], avoid: [] })
    expect(h.captured, 'top-up reached the model call').toHaveLength(1)
    return sizeOf(h.captured[0])
  },
  'program builder': () => call(routes.program, {
    programName: 'Test', equipment: ['barbell', 'machine'], sessionsPerWeek: 3, timePerSessionMinutes: 60, musclesToFocus: ['Hamstrings'],
    goal: 'hypertrophy', progressionMode: 'linear', totalWeeks: 12, scheduleType: 'weekly', weeklyDays: [0, 2, 4],
  }),
  'builder chat': () => call(routes.chat, { message: 'swap something', program: PROGRAM, chatHistory: [], equipment: ['machine'] }),
  'new exercise': () => call(routes.exercise, { name: 'Cable Row' }),
  // Static part only: the signals the route gathers come from many tables. See the header.
  'workout plan (system prompt + user prompt from neutral signals)': async () => sizeOf({
    system: buildSystemPrompt('strength'),
    prompt: buildUserPrompt(SIGNALS, {} as SessionPeriodization, '2026-12-09'),
  }),
}

// Ceilings: the measured size (system prompt + prompt, characters) rounded up to the next 25, so growth is a
// diff to this file and the rounding stays well inside the 5% floor. Measured on main at the time of #4502.
const CEILING: Record<string, number> = {
  // #5267: the three scan figures grew ~200 with the line asking for each ingredient's alcohol.
  'scan, photo': 2_650,
  'scan, web page': 2_850,
  // #4757: the data note and the fenced text added ~310.
  'scan, typed text': 2_975,
  // #5065: 2,754 now; each meal's own targets and the fatty-cut rule added ~470.
  'meal plan': 2_775,
  'one meal': 2_075,
  'one meal, rewrite': 2_425,
  // #4630: 1,036 now; the fence's data note and its tags added ~310 to the 7xx measured on main.
  'top-up': 1_050,
  // #4757: 5,210 now; the data note and four fences added ~335.
  'program builder': 5_300,
  // #4757: the message and history are cleaned but not fenced (they are the request), so no data note.
  // #5064 added ~350: change only what was asked, and a session floor for rebuilds only.
  'builder chat': 3_450,
  // #4757: 2,115 now; the data note and the fence added ~290.
  'new exercise': 2_200,
  'workout plan (system prompt + user prompt from neutral signals)': 6_525,
}

const seen: Record<string, Sizes> = {}
beforeAll(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  for (const [name, run] of Object.entries(MEASURED)) seen[name] = await run()
}, 60_000)

describe('what each model route sends, in characters (#4502)', () => {
  describe.each(Object.keys(MEASURED))('%s', name => {
    it('stays inside its pinned size', () => {
      expect(seen[name].total).toBeLessThanOrEqual(CEILING[name])
    })
    it('is not pinned so loosely that growth hides: within 5% of the ceiling', () => {
      expect(seen[name].total).toBeGreaterThan(CEILING[name] * 0.95)
    })
  })
})
