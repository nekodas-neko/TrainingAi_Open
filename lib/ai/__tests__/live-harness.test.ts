// #4504 — the live measurement's driver, proven with no model and no network: the gate, the zero-request
// guarantee, the counts, the stop rule, the 49-request guard and the recorder. Nothing here sets an
// opt-in variable for real; every environment is a plain object handed to the function under test.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { recordDevAiCall } from '@/lib/ai/dev-call-budget'
import { AI_SECTIONS } from '@/lib/ai/instrument'
import { COACH_LOOP_STEPS } from '@/lib/coach/step-limit'
import {
  APPROVAL_ISSUE, REQUEST_CEILING, FIXTURE_DIR, assertScratchDatabase, capCallsInWindow, fixturePath, liveGate, LiveRun,
  recordFixture, scanFixtureDir, tallyJson, tallyStream, chartOutcome, isGoogleRefusal, type CaseContext, type LiveCase,
} from './live-harness'
import { buildCases, COACH_FILE_CASES, ROUTES_FILE_CASES, COACH_WORST, MEAL_PLAN_WORST } from './live-cases'
import { SEED, SEED_UUIDS } from './live-seed'
import { runLiveSuite, type SuiteDeps } from './live-suite'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'live-harness-'))
const dirs: string[] = []
const scratch = () => { const d = tmp(); dirs.push(d); return d }
afterEach(() => { vi.restoreAllMocks(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

const ALL_ON = (store: string) => ({
  RUN_LIVE_AI_TESTS: '1', GOOGLE_GENERATIVE_AI_API_KEY: 'not-a-real-key', AI_DEV_DAILY_CALL_LIMIT: '50',
  LIVE_AI_APPROVED_BY_ISSUE: APPROVAL_ISSUE, AI_DEV_CALL_LOG_PATH: store,
}) as Record<string, string | undefined>

describe('the gate fails closed', () => {
  it('opens only when everything holds', () => {
    expect(liveGate(ALL_ON(path.join(scratch(), 'none.json')))).toEqual({ open: true })
  })

  for (const missing of ['RUN_LIVE_AI_TESTS', 'GOOGLE_GENERATIVE_AI_API_KEY', 'AI_DEV_DAILY_CALL_LIMIT', 'LIVE_AI_APPROVED_BY_ISSUE']) {
    it(`is closed, with one reason, when ${missing} is missing`, () => {
      const env = ALL_ON(path.join(scratch(), 'none.json'))
      delete env[missing]
      const g = liveGate(env)
      expect(g.open).toBe(false)
      expect(g.open === false && g.reason).toMatch(new RegExp(missing))
    })
  }

  it('is closed for a wrong opt-in value, a wrong issue number, and a limit above 50', () => {
    const store = path.join(scratch(), 'none.json')
    expect(liveGate({ ...ALL_ON(store), RUN_LIVE_AI_TESTS: 'true' }).open).toBe(false)
    expect(liveGate({ ...ALL_ON(store), LIVE_AI_APPROVED_BY_ISSUE: '4504' }).open).toBe(false)
    expect(liveGate({ ...ALL_ON(store), AI_DEV_DAILY_CALL_LIMIT: '51' }).open).toBe(false)
    expect(liveGate({ ...ALL_ON(store), AI_DEV_DAILY_CALL_LIMIT: '100x' }).open).toBe(false)
    expect(liveGate({ ...ALL_ON(store), AI_DEV_DAILY_CALL_LIMIT: '50' }).open).toBe(true)
    expect(liveGate({ ...ALL_ON(store), AI_DEV_DAILY_CALL_LIMIT: '10' }).open).toBe(true)
  })

  it('is closed for the first file when the cap store already counts a call, and open for the second', () => {
    const store = path.join(scratch(), 'calls.json')
    const env = ALL_ON(store)
    expect(liveGate(env, { first: true }).open).toBe(true)
    recordDevAiCall({ NODE_ENV: 'development', AI_DEV_CALL_LOG_PATH: store })
    expect(capCallsInWindow(env)).toBe(1) // the harness reads the store the cap writes
    const g = liveGate(env, { first: true })
    expect(g.open === false && g.reason).toMatch(/already shows 1 calls/)
    expect(liveGate(env, { first: false }).open).toBe(true)
  })

  it('is closed in this very process: CI sets none of it', () => {
    expect(liveGate(process.env).open).toBe(false)
  })
})

describe('with the gate closed, zero requests leave', () => {
  const makeDepsMustNotRun = vi.fn(async (): Promise<SuiteDeps> => { throw new Error('built dependencies behind a closed gate') })

  for (const missing of ['RUN_LIVE_AI_TESTS', 'GOOGLE_GENERATIVE_AI_API_KEY', 'AI_DEV_DAILY_CALL_LIMIT', 'LIVE_AI_APPROVED_BY_ISSUE']) {
    it(`${missing} missing: every case skipped, no dependency built, fetch never called`, async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('a request left'))
      const env = ALL_ON(path.join(scratch(), 'none.json'))
      delete env[missing]
      const lines: string[] = []
      for (const first of [true, false]) {
        const out = await runLiveSuite(buildCases(), { env, first, makeDeps: makeDepsMustNotRun, print: l => lines.push(l) })
        expect(out.skipped).toMatch(new RegExp(missing))
        expect(out.results).toHaveLength(12)
        expect(out.results.every(r => !r.ran && r.skipped)).toBe(true)
      }
      expect(makeDepsMustNotRun).not.toHaveBeenCalled()
      expect(fetchSpy).not.toHaveBeenCalled()
      expect(lines.every(l => l.startsWith('[live] skipped all 12 cases:'))).toBe(true)
    })
  }

  it('the two live files gate on liveGate and never set an opt-in themselves', () => {
    for (const f of ['coach-turns.live.test.ts', 'routes.live.test.ts']) {
      const src = fs.readFileSync(path.join(__dirname, f), 'utf8')
      expect(src).toMatch(/describe\.skipIf\(!gate\.open\)/)
      expect(src).toMatch(/liveGate\(process\.env/)
      expect(src).not.toMatch(/process\.env\.\w+\s*=[^=]/)
      expect(src).not.toMatch(/stubEnv/)
    }
  })
})

describe('the twelve cases', () => {
  it('are in the order of #4505, six to a file', () => {
    expect(buildCases().map(c => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(COACH_FILE_CASES().map(c => c.id)).toEqual(['scan-text', 'coach-plain', 'coach-food', 'coach-chart', 'coach-too-heavy', 'coach-injury'])
    expect(ROUTES_FILE_CASES().map(c => c.id)).toEqual(['scan-photo', 'meal-plan-day', 'meal-reroll', 'program-build', 'builder-chat', 'exercise-new'])
  })

  it('count a Coach turn from the loop and the SDK retries, not from a guess', () => {
    expect(COACH_WORST).toBe(COACH_LOOP_STEPS + AI_SECTIONS.coach.retries)
    for (const c of buildCases().filter(c => c.feature === 'coach')) expect(c.worstRequests).toBe(COACH_WORST)
    // A meal plan tops up each of its meals as well as drafting them: more than the 2 the question assumed.
    expect(MEAL_PLAN_WORST).toBeGreaterThan(2)
  })
})

// ── counts ──────────────────────────────────────────────────────────────────────

const sse = (parts: unknown[]) => new Response(parts.map(p => `data: ${JSON.stringify(p)}\n\n`).join('') + 'data: [DONE]\n\n', { status: 200 })
const TEXT = 'THE-WORDS-OF-A-REPLY'
const chartCall = (id: string) => [{ type: 'tool-input-available', toolCallId: id, toolName: 'renderChart', input: {} }]

describe('the tally reads counts, never words', () => {
  it('counts parts, steps, tools and a chart shown first time', async () => {
    const t = await tallyStream(sse([
      { type: 'start' }, { type: 'start-step' },
      { type: 'tool-input-available', toolCallId: 'a', toolName: 'getTrendSeries', input: {} },
      { type: 'tool-output-available', toolCallId: 'a', output: {} },
      { type: 'start-step' }, ...chartCall('b'), { type: 'tool-output-available', toolCallId: 'b', output: {} },
      { type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: TEXT }, { type: 'finish' },
    ]))
    expect(t).toMatchObject({ http: 200, accepted: true, steps: 2, tools: { getTrendSeries: 1, renderChart: 1 }, chart: 'shown-first-time', textPieces: 1 })
    expect(JSON.stringify(t)).not.toContain(TEXT)
  })

  it('reads a chart refused and then shown as "after a retitle", and refused with words as words only', async () => {
    const retitled = await tallyStream(sse([
      ...chartCall('1'), { type: 'tool-output-error', toolCallId: '1', errorText: 'x' },
      ...chartCall('2'), { type: 'tool-output-available', toolCallId: '2', output: {} },
    ]))
    expect(retitled.chart).toBe('shown-after-retitle')
    const words = await tallyStream(sse([
      ...chartCall('1'), { type: 'tool-output-error', toolCallId: '1', errorText: 'x' },
      { type: 'text-delta', id: 't', delta: TEXT },
    ]))
    expect(words.chart).toBe('refused-words-only')
    expect(chartOutcome([], true)).toBe('not-called')
    expect(chartOutcome(['refused'], false)).toBe('refused-no-answer')
  })

  it('reads an error part as a refused turn, and a non-200 as not accepted', async () => {
    expect((await tallyStream(sse([{ type: 'start' }, { type: 'error', errorText: 'x' }]))).accepted).toBe(false)
    expect((await tallyStream(new Response('{}', { status: 502 }))).accepted).toBe(false)
    expect(await tallyJson(Response.json({ a: 1, b: TEXT }))).toMatchObject({ accepted: true, keys: 2 })
  })

  it('calls a 4xx that is not a rate limit a refusal', () => {
    expect([400, 401, 403, 404].every(isGoogleRefusal)).toBe(true)
    expect([200, 429, 408, 500, 503].some(isGoogleRefusal)).toBe(false)
  })
})

// ── the run: stop rule and the guard ────────────────────────────────────────────

/** A fake meter that a case moves by hand: each case "makes" the requests it is told to, with the statuses given. */
function harness(opts: { used?: number } = {}) {
  const statuses: number[] = []
  let used = opts.used ?? 0
  const lines: string[] = []
  const ctx: CaseContext = { post: async () => new Response('{}') }
  const run = new LiveRun({
    meter: { used: () => used, statuses: () => statuses }, readLog: async () => [], ctx, print: l => lines.push(l), logWaitMs: 0,
  })
  const make = (n: number, feature: LiveCase['feature'], worst: number, google: number[], id = `case-${n}`): LiveCase => ({
    n, id, feature, worstRequests: worst, stream: false,
    run: async () => { for (const s of google) { statuses.push(s); used++ } return new Response('{}', { status: 200 }) },
  })
  return { run, make, lines, statuses, used: () => used }
}

describe('a feature stops at its first refusal from Google', () => {
  it('skips the later cases of that feature and runs the others', async () => {
    const h = harness()
    const r1 = await h.run.runCase(h.make(1, 'coach', 7, [400]))
    const r2 = await h.run.runCase(h.make(2, 'coach', 7, [200]))
    const r3 = await h.run.runCase(h.make(3, 'scan', 2, [200]))
    expect(r1.refusedByGoogle).toBe(true)
    expect(r2.ran).toBe(false)
    expect(r2.skipped).toMatch(/coach stopped after Google refused/)
    expect(r3.ran).toBe(true)
    expect(h.used()).toBe(2) // the skipped case made no request
  })

  it('does not stop for a rate limit or a server error', async () => {
    const h = harness()
    await h.run.runCase(h.make(1, 'coach', 7, [429, 200]))
    await h.run.runCase(h.make(2, 'coach', 7, [503, 200]))
    expect((await h.run.runCase(h.make(3, 'coach', 7, [200]))).ran).toBe(true)
  })
})

describe('the request guard', () => {
  it('stops, and stays stopped, when the next case could pass 49', async () => {
    const h = harness({ used: 43 })
    const a = await h.run.runCase(h.make(1, 'coach', 7, [200])) // 43 + 7 = 50 > 49
    const b = await h.run.runCase(h.make(2, 'scan', 2, [200]))  // would fit alone, but the run is stopped
    expect(a.ran).toBe(false)
    expect(a.skipped).toMatch(/could pass 49/)
    expect(b.ran).toBe(false)
    expect(h.used()).toBe(43)
  })

  it('lets a case that can reach exactly 49 run', async () => {
    const h = harness({ used: 42 })
    expect((await h.run.runCase(h.make(1, 'coach', 7, [200]))).ran).toBe(true)
    expect(REQUEST_CEILING).toBe(49)
  })

  it('the whole list of twelve, run with every case making its worst, never passes 49', async () => {
    const h = harness()
    const cases = buildCases().map(c => ({ ...c, run: async () => { for (let i = 0; i < c.worstRequests; i++) { h.statuses.push(200) } ; return new Response('{}') } }))
    // The meter here is the statuses list, so each case's worst lands in it.
    const run = new LiveRun({ meter: { used: () => h.statuses.length, statuses: () => h.statuses }, readLog: async () => [], ctx: { post: async () => new Response('{}') }, print: () => {}, logWaitMs: 0 })
    for (const c of cases) await run.runCase(c)
    expect(h.statuses.length).toBeLessThanOrEqual(REQUEST_CEILING)
    expect(run.results.some(r => !r.ran)).toBe(true) // the worst case does not fit, so some were skipped
  })
})

describe('what is printed is counts', () => {
  it('prints no reply text and no seed value', async () => {
    const h = harness()
    const c: LiveCase = { n: 1, id: 'plain', feature: 'coach', worstRequests: 7, stream: true, run: async () => sse([{ type: 'start-step' }, { type: 'text-delta', id: 't', delta: TEXT }]) }
    await h.run.runCase(c)
    expect(h.lines.join('\n')).not.toContain(TEXT)
    expect(h.lines[0]).toMatch(/^\[live 01\/12 plain\] accepted=true http=200 /)
  })
})

// ── the scratch-database check ──────────────────────────────────────────────────

describe('the scratch database', () => {
  it('refuses trainingai_dev, another user, and a URL with no database', () => {
    expect(() => assertScratchDatabase('postgresql://u:p@localhost:5433/trainingai_dev', 0)).toThrow(/trainingai_dev/)
    expect(() => assertScratchDatabase('postgresql://u:p@/trainingai_dev?host=/tmp&port=5433', 0)).toThrow(/trainingai_dev/)
    expect(() => assertScratchDatabase('postgresql://u:p@localhost/scratch', 2)).toThrow(/2 users/)
    expect(() => assertScratchDatabase(undefined, 0)).toThrow(/no database/)
    expect(() => assertScratchDatabase('postgresql://u:p@localhost/scratch', 1)).not.toThrow()
  })
})

// ── the recorder ────────────────────────────────────────────────────────────────

describe('the recorder', () => {
  const seed = { email: SEED.email, uuids: SEED_UUIDS }
  const c = { id: 'coach-plain', feature: 'coach' as const }
  const on = { RECORD_AI_FIXTURES: '1' }

  it('writes nothing unless RECORD_AI_FIXTURES=1', async () => {
    const dir = scratch()
    expect(await recordFixture(c, new Response('ok'), seed, {}, dir)).toBeNull()
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('keeps a clean response under <section>-<case>.json, and a seed uuid is allowed', async () => {
    const dir = scratch()
    expect(await recordFixture(c, new Response(`hello ${SEED.userId}`), seed, on, dir)).toBe('saved')
    const file = fixturePath('coach', 'coach-plain', dir)
    expect(path.basename(file)).toBe('coach-coach-plain.json')
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject({ section: 'coach', case: 'coach-plain', status: 200 })
  })

  for (const [name, body] of [
    ['the seed email', `mail ${SEED.email.toUpperCase()}`],
    ['a uuid that is not in the seed', 'id 11111111-2222-4333-8444-555555555555'],
    ['a Google key', `k AIza${'a'.repeat(35)}`],
    ['a bearer token', `Authorization: Bearer ${'x'.repeat(30)}`],
    ['the key variable name', 'GOOGLE_GENERATIVE_AI_API_KEY=abc'],
  ] as const) {
    it(`refuses a body holding ${name}, and writes no file`, async () => {
      const dir = scratch()
      expect(await recordFixture(c, new Response(body), seed, on, dir)).toMatch(/^refused:/)
      expect(fs.readdirSync(dir)).toEqual([])
    })
  }

  it('the scan finds a bad file with the same patterns, and passes an empty or absent folder', () => {
    const dir = scratch()
    expect(scanFixtureDir(dir, seed)).toEqual([])
    expect(scanFixtureDir(path.join(dir, 'nope'), seed)).toEqual([])
    fs.writeFileSync(path.join(dir, 'coach-x.json'), `{"b":"${SEED.email}"}`)
    expect(scanFixtureDir(dir, seed)).toEqual(['coach-x.json: holds the seed email'])
  })
})

describe('the committed fixture folder', () => {
  it('holds nothing that leaks the seed, a stray uuid or a key (and is allowed to be empty)', () => {
    expect(scanFixtureDir(FIXTURE_DIR, { email: SEED.email, uuids: SEED_UUIDS })).toEqual([])
  })
})
