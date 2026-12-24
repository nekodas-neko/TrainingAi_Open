// #5065 — the whole-day meal measurement, run in CI against the fake Gemini over the real wire guard and a
// throwaway database. NO MODEL CALL is made: `fetch` is the fake's, so its own request count is what left.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { Pool } from 'pg'
import { withDatabase } from '@/lib/data/postgres/__tests__/migration-test-lock'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { SCRATCH_TEARDOWN_HOOK_MS, tearDownScratchDatabase } from './helpers/scratch-database'
import { MEAL_CEILING, fatOfMain, mealDayCeiling, mealDayGate, reportLines, runMealDays } from './meal-day-measure'
import { liveDeps } from './live-suite'
import { liveGate } from './live-harness'
import { seedScratch } from './live-seed'

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-00000000a501', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: () => {} }))

const dirs: string[] = []
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'meal-day-')); dirs.push(d); return d }
const env = (extra: Record<string, string> = {}): Record<string, string | undefined> => {
  const dir = tmp()
  return {
    RUN_LIVE_AI_TESTS: '1', GOOGLE_GENERATIVE_AI_API_KEY: 'made-up-key', AI_DEV_DAILY_CALL_LIMIT: '50',
    LIVE_AI_APPROVED_BY_ISSUE: '5081', LIVE_AI_CEILING: '3', AI_DEV_CALL_LOG_PATH: path.join(dir, 'calls.json'),
    LIVE_AI_COUNT_FILE: path.join(dir, 'count.json'), LIVE_AI_MEAL_REPORT: path.join(dir, 'report.txt'),
    DATABASE_URL: process.env.DATABASE_URL, ...extra,
  }
}
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }) })

const food = (name: string, weightG: number, caloriesPer100g: number, proteinPer100g: number, carbsPer100g: number, fatPer100g: number) =>
  ({ name, weightG, caloriesPer100g, proteinPer100g, carbsPer100g, fatPer100g })
const salmon = food('Salmon', 150, 208, 20, 0, 13)
const breast = food('Chicken breast', 150, 165, 31, 0, 3.6)
const oil = food('Olive oil', 10, 884, 0, 0, 100)
const rice = food('Rice', 200, 130, 2.7, 28, 0.3)

describe('the gate and the ceiling', () => {
  it('opens only under this run\'s approval, with a ceiling of at most 6', () => {
    expect(mealDayGate(env())).toEqual({ open: true })
    // The twelve cases stay shut under this approval, and this run stays shut under theirs.
    expect(liveGate(env()).open).toBe(false)
    expect(mealDayGate(env({ LIVE_AI_APPROVED_BY_ISSUE: '4505' })).open).toBe(false)
    for (const bad of ['', '0', '7', '49', '3.5', 'six']) {
      expect(mealDayCeiling(env({ LIVE_AI_CEILING: bad })), bad).toBeNull()
      expect(mealDayGate(env({ LIVE_AI_CEILING: bad })).open, bad).toBe(false)
    }
    expect(mealDayCeiling(env({ LIVE_AI_CEILING: String(MEAL_CEILING) }))).toBe(6)
  })

  it('a closed gate builds nothing', async () => {
    const makeDeps = vi.fn()
    const out = await runMealDays({ env: env({ LIVE_AI_CEILING: '7' }), makeDeps, print: () => {} })
    expect(out.skipped).toMatch(/LIVE_AI_CEILING/)
    expect(makeDeps).not.toHaveBeenCalled()
  })
})

describe('reading a plan', () => {
  it('says when a fatty main came with added fat', () => {
    expect(fatOfMain([salmon, rice, oil])).toMatchObject({ main: 'Salmon', fattyMain: true, added: ['Olive oil'], addedFatG: 10 })
    expect(fatOfMain([breast, rice, oil])).toMatchObject({ main: 'Chicken breast', fattyMain: false, added: ['Olive oil'] })
    expect(fatOfMain([salmon, rice])).toMatchObject({ fattyMain: true, added: [] })
  })

  it('writes each meal\'s four targets and results, and what is over', () => {
    const lines = reportLines('after', [{
      run: 1, http: 200, requests: 1, cut: false,
      meals: [{ ingredients: [salmon, rice, oil], actual: { calories: 660, proteinG: 45, carbsG: 75, fatG: 28 },
        targetCalories: 640, targetProteinG: 45, targetCarbsG: 75, targetFatG: 18 }],
    }]).join('\n')
    expect(lines).toContain('kcal target 640 got 660 | protein target 45 got 45 | carbs target 75 got 75 | fat target 18 got 28')
    expect(lines).toContain('over=fat fatty-main=true fatty-main-with-added-fat=true added-fat-g=10')
    expect(lines).toContain('meals=1 over-on-fat=1 over-on-calories=0 fatty-main-with-added-fat=1')
  })
})

const canRun = !!process.env.DATABASE_URL
const SCRATCH = `meal_day_5065_${process.pid}_${Date.now().toString(36)}`

describe.skipIf(!canRun)('the meal-day run over the fake Gemini', () => {
  let admin: Pool
  const original = process.env.DATABASE_URL
  const realFetch = globalThis.fetch

  beforeAll(async () => {
    admin = new Pool({ connectionString: withDatabase(original!, 'postgres'), max: 1 })
    admin.on('error', () => {})
    await admin.query(`CREATE DATABASE ${SCRATCH}`)
    process.env.DATABASE_URL = withDatabase(original!, SCRATCH)
    const { ensureSchema } = await import('@/lib/data/postgres/client')
    await ensureSchema()
    await seedScratch(process.env.DATABASE_URL)
  }, 180_000)

  afterEach(() => { globalThis.fetch = realFetch; vi.unstubAllEnvs() })

  afterAll(async () => {
    const { getPool } = await import('@/lib/data/postgres/client')
    await tearDownScratchDatabase({ admin, pool: getPool(), name: SCRATCH, restore: () => { process.env.DATABASE_URL = original } })
  }, SCRATCH_TEARDOWN_HOOK_MS)

  /** The real provider over the fake's `fetch`, under the real wire guard. */
  async function run(ceiling: string, meals: unknown[]) {
    vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'made-up-key')
    gemini.reset()
    gemini.script(text({ planName: 'Test plan', restDayAdjustment: '', meals }))
    globalThis.fetch = gemini.fetch as typeof fetch
    const e = env({ LIVE_AI_CEILING: ceiling })
    const lines: string[] = []
    const out = await runMealDays({ env: e, makeDeps: c => liveDeps(e, c), print: l => lines.push(l) })
    return { out, lines, report: fs.readFileSync(out.file!, 'utf8') }
  }

  it('the request after the ceiling is refused, not sent', async () => {
    // A meal of toast alone is short, so the plan asks for top-ups after its first request.
    const toast = { notes: '', ingredients: [food('Toast', 60, 265, 9, 49, 3)] }
    const { out, lines, report } = await run('1', ['A', 'B', 'C'].map(n => ({ ...toast, name: `Meal ${n}` })))
    expect(gemini.requests).toHaveLength(1)
    expect(out.runs).toHaveLength(1)
    expect(out.runs[0]).toMatchObject({ requests: 1, cut: true })
    expect(report).toContain('cut-by-ceiling=true')
    expect(lines.some(l => l.includes('skipped: the wire guard has stopped'))).toBe(false)
  }, 120_000)

  it('runs the plan until the ceiling and starts no more', async () => {
    const meal = { notes: '', name: 'Salmon rice', ingredients: [salmon, rice, oil] }
    const { out, report } = await run('2', [meal, meal, meal])
    expect(gemini.requests.length).toBeLessThanOrEqual(2)
    expect(out.runs.length).toBeGreaterThanOrEqual(1)
    expect(report).toContain('fatty-main=true')
    expect(report.match(/ {2}meal \d: kcal target/g)!.length).toBe(out.runs.length * 3)
  }, 120_000)
})
