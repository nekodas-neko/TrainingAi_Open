// #4504 — the twelve cases of the live measurement (#4505), run in CI against the fake Gemini
// (`helpers/fake-gemini.ts`): the same case list, the same runner, the same tally, a real scratch
// database seeded by `seedScratch`. NO MODEL CALL is made: `fetch` is the fake's, and no opt-in
// variable is set. What it proves: every route reaches the model from the seeded account (the seed is
// complete), the counts are read from the stream and from `ai_call_log`, and nothing a reply said is printed.
//
// Needs a Postgres (DATABASE_URL, as the other database tests); it makes its own throwaway database.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { SCRATCH_TEARDOWN_HOOK_MS, tearDownScratchDatabase } from './helpers/scratch-database'
import { Pool } from 'pg'
import { and, eq, gte } from 'drizzle-orm'
import { gemini, text, functionCall, type GeminiReply } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { todayInTz } from '@trainingai/shared/date-utils'
import { withDatabase } from '@/lib/data/postgres/__tests__/migration-test-lock'
import { buildCases, liveCases, LIVE_ORDER } from './live-cases'
import { runCases, routeContext } from './live-suite'
import { seedScratch, SEED, SEED_TZ } from './live-seed'
import type { LogReader } from './live-harness'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-00000000a501', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))

const canRun = !!process.env.DATABASE_URL
// One database per run (pid and time), so two runs at once on one machine never drop each other's.
const SCRATCH = `live_harness_dry_4504_${process.pid}_${Date.now().toString(36)}`
const REPLY_WORDS = 'ZZ-reply-words-that-must-never-be-printed'

const meal = (name: string) => ({
  name, notes: 'Ten minutes.',
  ingredients: [
    { name: 'Chicken breast', weightG: 150, caloriesPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6 },
    { name: 'White rice, cooked', weightG: 200, caloriesPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3 },
  ],
})
const goodScan = text({
  identified: true,
  candidates: [{ name: 'Toast and egg', brand: null, confidence: 'high', notes: null, fiberG: 2, sugarG: 1, sodiumMg: 300, satFatG: 1,
    ingredients: [{ name: 'Toast', weightG: 60, caloriesPer100g: 265, proteinPer100g: 9, carbsPer100g: 49, fatPer100g: 3 }] }],
})

const INJURY_CARD = {
  kind: 'change_preview', title: 'Log a shoulder injury',
  patch: { domain: 'injury', targetId: null, changes: [
    { id: 'c1', field: 'muscleName', from: null, to: 'shoulders' },
    { id: 'c2', field: 'severity', from: null, to: 'mild' },
    { id: 'c3', field: 'notes', from: null, to: 'Left' },
  ] },
}
// One reply holding the sentence and then the chart call, as the instructions ask.
const wordsThenChart: GeminiReply = {
  json: { candidates: [{ content: { role: 'model', parts: [
    { text: REPLY_WORDS },
    { functionCall: { name: 'renderChart', args: { kind: 'chart', chartType: 'bar', title: 'Volume', labels: ['a', 'b'], datasets: [{ label: 'Sets', data: [1, 2] }] } } },
  ] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7, totalTokenCount: 18 } },
}

const SCRIPTS: Record<string, GeminiReply[]> = {
  'scan-text': [goodScan],
  'coach-plain': [text(`${REPLY_WORDS}?`)],
  'coach-food': [functionCall('getNutritionDay', { date: todayInTz(SEED_TZ) }), text(REPLY_WORDS)],
  'coach-chart': [functionCall('getTrendSeries', { metric: 'training_volume', bucket: 'week', byMuscle: true }), wordsThenChart, text(REPLY_WORDS)],
  'coach-too-heavy': [text(REPLY_WORDS)],
  'coach-injury': [functionCall('proposeChange', INJURY_CARD), text(REPLY_WORDS)],
  'scan-photo': [goodScan],
  'meal-plan-day': [text({ planName: 'Test plan', restDayAdjustment: '', meals: [meal('Meal A'), meal('Meal B'), meal('Meal C')] })],
  'meal-reroll': [text(meal('Meal R'))],
  'program-build': [text({ name: 'Plan', reasoning: 'Built.', sessions: [
    { icon: '🏋️', exercises: [{ name: 'Seed Barbell Bench Press', exerciseRole: 'primary', progressionStyleName: 'General' }, { name: 'Seed Dumbbell Fly', exerciseRole: 'accessory', progressionStyleName: 'General' }] },
    { icon: '🏋️', exercises: [{ name: 'Seed Cable Row', exerciseRole: 'primary', progressionStyleName: 'General' }, { name: 'Seed Lat Pulldown', exerciseRole: 'secondary', progressionStyleName: 'General' }] },
    { icon: '🏋️', exercises: [{ name: 'Seed Barbell Squat', exerciseRole: 'primary', progressionStyleName: 'General' }, { name: 'Seed Machine Leg Press', exerciseRole: 'secondary', progressionStyleName: 'General' }] },
  ] })],
  'builder-chat': [text({ response: 'Kept.', program: { name: 'Plan', sessions: [{ name: 'Pull', icon: '🫷', exercises: [{ name: 'Barbell Row', exerciseRole: 'accessory', progressionStyleName: 'Standard' }] }] } })],
  'exercise-new': [text({ normalizedName: 'Cable Row', instructions: 'Sit tall. Pull to the ribs. Pause. Return slowly.', muscles: [{ muscle: 'Lats', role: 'main' }], equipment: ['cable'] })],
}

describe.skipIf(!canRun)('the twelve live cases, against the fake Gemini and a seeded scratch database', () => {
  let admin: Pool
  const original = process.env.DATABASE_URL

  beforeAll(async () => {
    admin = new Pool({ connectionString: withDatabase(original!, 'postgres'), max: 1 })
    admin.on('error', () => {})
    await admin.query(`DROP DATABASE IF EXISTS ${SCRATCH} WITH (FORCE)`)
    await admin.query(`CREATE DATABASE ${SCRATCH}`)
    process.env.DATABASE_URL = withDatabase(original!, SCRATCH)
    const { ensureSchema } = await import('@/lib/data/postgres/client')
    await ensureSchema()
    await seedScratch(process.env.DATABASE_URL)
  }, 180_000)

  afterAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    // End the pool and wait for it, then drop only once the server shows no backend left on the database:
    // a drop under an open pool kills its connections ("terminating connection") after the tests passed (#4552).
    // A pool left open still fails here by name, and the database is dropped all the same.
    await tearDownScratchDatabase({ admin, pool: getPool(), name: SCRATCH, restore: () => { process.env.DATABASE_URL = original } })
  }, SCRATCH_TEARDOWN_HOOK_MS)

  it('runs all twelve in order, each reaches the model, and prints counts only', async () => {
    const { getDb } = await import('@/lib/data/postgres/client')
    const s = await import('@/lib/data/postgres/schema')
    gemini.reset()
    const lines: string[] = []
    const readLog: LogReader = async since => (await getDb().select().from(s.aiCallLog)
      .where(and(eq(s.aiCallLog.userId, SEED.userId), gte(s.aiCallLog.createdAt, since))))
      .map(r => ({ section: r.section, ok: r.ok, inputTokens: r.inputTokens, outputTokens: r.outputTokens, latencyMs: r.latencyMs }))
    const cases = liveCases().map(c => ({ ...c, run: (ctx: Parameters<typeof c.run>[0]) => { gemini.script(...SCRIPTS[c.id]); return c.run(ctx) } }))
    const results = await runCases(cases, {
      meter: { used: () => gemini.requests.length, statuses: () => gemini.requests.map(r => r.status ?? 0) },
      readLog, ctx: routeContext,
    }, l => lines.push(l))

    expect(results.map(r => r.id)).toEqual([...LIVE_ORDER])
    expect(buildCases().map(c => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    for (const r of results) {
      expect(r.ran, `${r.id}: ${r.skipped ?? lines.find(l => l.includes(r.id))}`).toBe(true)
      expect(r.requests, lines.find(l => l.includes(r.id))).toBeGreaterThanOrEqual(1)
    }
    expect(lines).toHaveLength(12)
    expect(lines.join('\n')).not.toContain(REPLY_WORDS)
    expect(lines.join('\n')).not.toContain(SEED.email)
    // The food question reached the food tool, and its turn made more than one request.
    const food = results.find(r => r.id === 'coach-food')!
    expect(food.tally?.tools.getNutritionDay).toBe(1)
    expect(food.requests).toBe(2)
    // The yes/no answers are read off the stream.
    const line = (id: string) => lines.find(l => l.includes(` ${id}]`))
    expect(line('coach-plain')).toContain('asked=true proposed=false')
    expect(line('coach-chart')).toContain('sentence-before-chart=true')
    expect(line('coach-injury')).toContain('injury-proposal=true listed-area=true side-in-note=true')
    // Every case but a refused one was accepted.
    for (const r of results) expect(r.tally?.accepted, `${r.id} ${lines.find(l => l.includes(r.id))}`).toBe(true)
  }, 120_000)
})
