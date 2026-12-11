// #4504 — the live measurement's driver, proven with no model and no network: the gate, the zero-request
// guarantee, the counts, the stop rule, the 49-request guard and the recorder. Nothing here sets an
// opt-in variable for real; every environment is a plain object handed to the function under test.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { recordDevAiCall } from '@/lib/ai/dev-call-budget'
import { billing429, rateLimited } from '@/lib/ai/__tests__/helpers/fake-gemini'
import {
  APPROVAL_ISSUE, REQUEST_CEILING, FIXTURE_DIR, assertScratchDatabase, capCallsInWindow, fixturePath, liveGate, LiveRun,
  recordFixture, scanFixtureDir, scratchFixtureDir, errorCategory, tallyJson, tallyStream, chartOutcome, isGoogleRefusal, type CaseContext, type LiveCase,
} from './live-harness'
import { buildCases, liveCases, LIVE_ORDER, COACH_WORST, MEAL_PLAN_WORST } from './live-cases'
import { SEED, SEED_UUIDS } from './live-seed'
import { runLiveSuite, type SuiteDeps } from './live-suite'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'live-harness-'))
const dirs: string[] = []
const scratch = () => { const d = tmp(); dirs.push(d); return d }
afterEach(() => { vi.restoreAllMocks(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

const ALL_ON = (store: string) => ({
  RUN_LIVE_AI_TESTS: '1', GOOGLE_GENERATIVE_AI_API_KEY: 'not-a-real-key', AI_DEV_DAILY_CALL_LIMIT: '50',
  LIVE_AI_APPROVED_BY_ISSUE: APPROVAL_ISSUE, AI_DEV_CALL_LOG_PATH: store, LIVE_AI_COUNT_FILE: path.join(path.dirname(store), 'wire-count.json'),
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

  it('is closed when the cap store already counts a call', () => {
    const store = path.join(scratch(), 'calls.json')
    const env = ALL_ON(store)
    expect(liveGate(env).open).toBe(true)
    recordDevAiCall({ NODE_ENV: 'development', AI_DEV_CALL_LOG_PATH: store })
    expect(capCallsInWindow(env)).toBe(1) // the harness reads the store the cap writes
    expect(liveGate(env)).toMatchObject({ open: false, reason: expect.stringMatching(/already shows 1 calls/) })
  })

  it('is closed in a production shell: a Railway variable or NODE_ENV=production', () => {
    const env = ALL_ON(path.join(scratch(), 'none.json'))
    expect(liveGate({ ...env, RAILWAY_ENVIRONMENT_NAME: 'production' })).toMatchObject({ open: false, reason: expect.stringMatching(/Railway/) })
    expect(liveGate({ ...env, RAILWAY_ENVIRONMENT_ID: 'abc' })).toMatchObject({ open: false, reason: expect.stringMatching(/Railway/) })
    expect(liveGate({ ...env, NODE_ENV: 'production' })).toMatchObject({ open: false, reason: expect.stringMatching(/NODE_ENV is production/) })
    // Under vitest's NODE_ENV=test the budget is active only because RUN_LIVE_AI_TESTS=1.
    expect(liveGate({ ...env, NODE_ENV: 'test' }).open).toBe(true)
  })

  it("is closed when the harness's own count file already exists (a run has started), until a person deletes it", () => {
    const env = ALL_ON(path.join(scratch(), 'none.json'))
    fs.writeFileSync(env.LIVE_AI_COUNT_FILE!, JSON.stringify({ attempts: 3 }))
    expect(liveGate(env)).toMatchObject({ open: false, reason: expect.stringMatching(/Delete it on purpose/) })
    fs.writeFileSync(env.LIVE_AI_COUNT_FILE!, 'not json')
    expect(liveGate(env).open).toBe(false)
    fs.unlinkSync(env.LIVE_AI_COUNT_FILE!)
    expect(liveGate(env).open).toBe(true)
  })

  it('is closed when the count file cannot be written (its path is under a plain file)', () => {
    const dir = scratch()
    const blocker = path.join(dir, 'blocker')
    fs.writeFileSync(blocker, 'x')
    const env = { ...ALL_ON(path.join(dir, 'none.json')), LIVE_AI_COUNT_FILE: path.join(blocker, 'count.json') }
    expect(liveGate(env)).toMatchObject({ open: false, reason: expect.stringMatching(/cannot be written/) })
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
      const out = await runLiveSuite(liveCases(), { env, makeDeps: makeDepsMustNotRun, print: l => lines.push(l) })
      expect(out.skipped).toMatch(new RegExp(missing))
      expect(out.results).toHaveLength(12)
      expect(out.results.every(r => !r.ran && r.skipped)).toBe(true)
      expect(makeDepsMustNotRun).not.toHaveBeenCalled()
      expect(fetchSpy).not.toHaveBeenCalled()
      expect(lines.every(l => l.startsWith('[live] skipped all 12 cases:'))).toBe(true)
    })
  }

  it('the one live file gates on liveGate and sets no opt-in itself; there are no halves to run alone', () => {
    const src = fs.readFileSync(path.join(__dirname, 'live-measurement.live.test.ts'), 'utf8')
    expect(src).toMatch(/describe\.skipIf\(!gate\.open\)/)
    expect(src).toMatch(/liveGate\(process\.env/)
    expect(src).not.toMatch(/process\.env\.\w+\s*=[^=]/)
    expect(src).not.toMatch(/stubEnv/)
    expect(fs.readdirSync(__dirname).filter(f => f.endsWith('.live.test.ts'))).toEqual(['live-measurement.live.test.ts'])
  })
})

describe('the twelve cases', () => {
  it('keep the numbers of #4505, and run in a fixed order: one case of each feature first', () => {
    expect(buildCases().map(c => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(liveCases().map(c => c.id)).toEqual([...LIVE_ORDER])
    expect(new Set(liveCases().map(c => c.id)).size).toBe(12)
    expect(new Set(liveCases().slice(0, 5).map(c => c.feature)).size).toBe(5)
  })

  it('count a Coach turn per step: 7 steps, each tried 3 times, is 21', () => {
    expect(COACH_WORST).toBe(21)
    for (const c of buildCases().filter(c => c.feature === 'coach')) expect(c.worstRequests).toBe(21)
    expect(MEAL_PLAN_WORST).toBe(8)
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

describe('the request guard (a courtesy: the wire holds the ceiling)', () => {
  it('skips a case that could pass 49, but a cheaper later case still runs', async () => {
    const h = harness({ used: 43 })
    const a = await h.run.runCase(h.make(1, 'coach', 7, [200])) // 43 + 7 = 50 > 49
    const b = await h.run.runCase(h.make(2, 'scan', 2, [200]))  // fits
    expect(a.ran).toBe(false)
    expect(a.skipped).toMatch(/could pass 49/)
    expect(b.ran).toBe(true)
    expect(h.used()).toBe(44)
  })

  it('lets a case that can reach exactly 49 run', async () => {
    const h = harness({ used: 42 })
    expect((await h.run.runCase(h.make(1, 'coach', 7, [200]))).ran).toBe(true)
    expect(REQUEST_CEILING).toBe(49)
  })

  it('stops the whole run when the wire has latched', async () => {
    let latched = false
    const run = new LiveRun({ meter: { used: () => 49, statuses: () => [], latched: () => latched }, readLog: async () => [], ctx: { post: async () => new Response('{}') }, print: () => {}, logWaitMs: 0, ceiling: 100 })
    const mk = (n: number): LiveCase => ({ n, id: `c${n}`, feature: 'scan', worstRequests: 1, stream: false, run: async () => new Response('{}') })
    expect((await run.runCase(mk(1))).ran).toBe(true)
    latched = true
    expect(await run.runCase(mk(2))).toMatchObject({ ran: false, skipped: expect.stringMatching(/wire guard has stopped/) })
  })
})

describe('refusals, rate limits and billing', () => {
  it('a billing refusal stops the whole run, not one feature', async () => {
    const statuses: number[] = []
    let billing = false
    const run = new LiveRun({ meter: { used: () => statuses.length, statuses: () => statuses, billing: () => billing }, readLog: async () => [], ctx: { post: async () => new Response('{}') }, print: () => {}, logWaitMs: 0 })
    const c1: LiveCase = { n: 1, id: 'a', feature: 'coach', worstRequests: 1, stream: false, run: async () => { statuses.push(429); billing = true; return new Response('{}', { status: 503 }) } }
    const c2: LiveCase = { n: 2, id: 'b', feature: 'scan', worstRequests: 1, stream: false, run: async () => new Response('{}') }
    await run.runCase(c1)
    expect(await run.runCase(c2)).toMatchObject({ ran: false, skipped: expect.stringMatching(/billing/) })
  })

  it('a plain 429 that fails a case stops that feature only, and says so', async () => {
    const h = harness()
    const failing: LiveCase = { n: 1, id: 'a', feature: 'coach', worstRequests: 1, stream: false, run: async () => { h.statuses.push(429); return new Response('{}', { status: 503 }) } }
    const r = await h.run.runCase(failing)
    expect(r.rateLimited).toBe(true)
    expect(h.lines[0]).toContain('rate-limited=true')
    expect((await h.run.runCase(h.make(2, 'coach', 1, [200]))).ran).toBe(false)
    expect((await h.run.runCase(h.make(3, 'scan', 1, [200]))).ran).toBe(true)
  })

  it('a 429 the SDK retried into success does not stop the feature', async () => {
    const h = harness()
    await h.run.runCase(h.make(1, 'coach', 3, [429, 200]))
    expect((await h.run.runCase(h.make(2, 'coach', 3, [200]))).ran).toBe(true)
  })

  it('prints attempts, counting one that got no answer', async () => {
    const h = harness()
    await h.run.runCase(h.make(1, 'scan', 2, [0, 0, 200]))
    expect(h.lines[0]).toMatch(/attempts=3 google=no-answer\/no-answer\/200 /)
  })

  it('withholds what a route logs during a case: only a count is printed', async () => {
    const h = harness()
    const loud: LiveCase = { n: 1, id: 'loud', feature: 'scan', worstRequests: 1, stream: false, run: async () => { console.error('Gemini scan error: SECRET-GOOGLE-MESSAGE', new Error('stack')); console.warn('also'); return new Response('{}') } }
    const before = console.error
    await h.run.runCase(loud)
    expect(console.error).toBe(before) // restored
    expect(h.lines.join('\n')).not.toContain('SECRET-GOOGLE-MESSAGE')
    expect(h.lines[0]).toContain('log-lines-withheld=2')
  })

  it("reads the fake Gemini's billing 429 as billing and its plain 429 as not", async () => {
    const { isAiBillingError } = await import('@/lib/ai/provider-paused')
    const body = (r: { json?: unknown; raw?: string }) => r.raw ?? JSON.stringify(r.json)
    expect(isAiBillingError({ statusCode: 429, message: '', responseBody: body(billing429()) })).toBe(true)
    expect(isAiBillingError({ statusCode: 429, message: '', responseBody: body(rateLimited()) })).toBe(false)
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
  const refused = (url: string, users = 1) => expect(() => assertScratchDatabase(url, users), url).toThrow()
  it('refuses trainingai_dev in every form, another user, and a URL with no database', () => {
    expect(() => assertScratchDatabase('postgresql://u:p@localhost:5433/trainingai_dev', 0)).toThrow(/trainingai_dev/)
    expect(() => assertScratchDatabase('postgresql://u:p@/trainingai_dev?host=/tmp&port=5433', 0)).toThrow(/trainingai_dev/)
    for (const u of [
      'postgresql://u:p@localhost/TrainingAI_Dev', 'postgresql://u:p@localhost/trainingai_dev_copy', 'postgresql://u:p@localhost/trainingai_dev/',
      'postgresql://u:p@localhost/scratch?dbname=trainingai_dev', 'postgresql://u:p@localhost/scratch?database=TrainingAI_Dev',
      'postgresql://u:p@localhost/trainingai%5Fdev', 'postgresql://u:p@localhost/%74rainingai_dev',
    ]) refused(u)
    expect(() => assertScratchDatabase('postgresql://u:p@localhost/scratch', 2)).toThrow(/2 users/)
    expect(() => assertScratchDatabase(undefined, 0)).toThrow(/no database/)
  })

  it('refuses a host that is not this machine, and a database named railway', () => {
    for (const u of [
      'postgresql://u:p@monorail.proxy.rlwy.net:12345/railway', 'postgresql://u:p@db.prod.example.com:5432/trainingai',
      'postgresql://u:p@localhost/railway', 'postgresql://u:p@localhost/Railway/', 'postgresql://u:p@/scratch?host=db.prod.example.com',
      'postgresql://u:p@10.0.0.5/scratch', 'postgresql://u:p@localhost.example.com/scratch',
    ]) refused(u)
  })

  it('accepts a local scratch database in every local form', () => {
    for (const u of [
      'postgresql://u:p@localhost/scratch', 'postgresql://u:p@127.0.0.1:5433/live_scratch', 'postgresql://u:p@[::1]:5432/scratch',
      'postgresql://u:p@/scratch?host=/tmp&port=5433', 'postgres://localhost/scratch',
    ]) expect(() => assertScratchDatabase(u, 1), u).not.toThrow()
  })
})

// ── the recorder ────────────────────────────────────────────────────────────────

const srcFolder = () => path.join(process.cwd(), 'lib/ai/__fixtures__/live')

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
    ['the newer key shape', `k AQ.${'Ab8R'.repeat(10)}`],
  ] as const) {
    it(`refuses a body holding ${name}, and writes no file`, async () => {
      const dir = scratch()
      expect(await recordFixture(c, new Response(body), seed, on, dir)).toMatch(/^refused:/)
      expect(fs.readdirSync(dir)).toEqual([])
    })
  }

  it('refuses the exact value of the key from the environment, whatever its shape', async () => {
    const dir = scratch()
    const env = { RECORD_AI_FIXTURES: '1', GOOGLE_GENERATIVE_AI_API_KEY: 'made-up-odd-shaped-key-123' }
    expect(await recordFixture(c, new Response('x made-up-odd-shaped-key-123 y'), seed, env, dir)).toMatch(/^refused:/)
    expect(fs.readdirSync(dir)).toEqual([])
    fs.writeFileSync(path.join(dir, 'coach-x.json'), 'made-up-odd-shaped-key-123')
    expect(scanFixtureDir(dir, seed, ['made-up-odd-shaped-key-123'])).toHaveLength(1)
  })

  it('on its default path it writes outside the source tree, under the repo\'s real source-write guard, and leaves nothing in lib/', async () => {
    const srcDir = path.join(process.cwd(), 'lib/ai/__fixtures__/live')
    const before = fs.existsSync(srcDir)
    try {
      expect(await recordFixture(c, new Response('{"ok":true}'), seed, on)).toBe('saved')
      const dir = scratchFixtureDir()
      expect(dir.startsWith(os.tmpdir())).toBe(true)
      expect(dir.startsWith(process.cwd() + path.sep)).toBe(false)
      expect(fs.readdirSync(dir)).toEqual(['coach-coach-plain.json'])
      expect(fs.existsSync(srcDir)).toBe(before)
    } finally {
      fs.rmSync(scratchFixtureDir(), { recursive: true, force: true })
    }
  })

  it('a write the source-write guard refuses is thrown by the recorder, and named by a category only', async () => {
    vi.spyOn(fs, 'mkdirSync').mockImplementation(() => undefined) // the guard covers writes, not mkdir: keep this test from creating a folder in lib/
    const err = await recordFixture(c, new Response('{}'), seed, on, srcFolder()).catch(e => e)
    expect(err).toBeInstanceOf(Error)
    expect(errorCategory(err)).toBe('source-write-guard')
    expect(errorCategory(Object.assign(new Error('secret /path'), { code: 'EACCES' }))).toBe('EACCES')
    expect(errorCategory(new Error('anything with a key AIza'))).toBe('unknown')
  })

  it('a recorder that fails does not abort the run: the case is finished, counted, and the line says fixture=error:<category>', async () => {
    const lines: string[] = []
    const statuses: number[] = []
    const run = new LiveRun({
      meter: { used: () => statuses.length, statuses: () => statuses }, readLog: async () => [], ctx: { post: async () => new Response('{}') },
      print: l => lines.push(l), logWaitMs: 0,
      recorder: async () => { throw new Error('write failed with Google said: sk-secret-secret-secret-1234') },
    })
    const mk = (n: number): LiveCase => ({ n, id: `c${n}`, feature: 'scan', worstRequests: 1, stream: false, run: async () => { statuses.push(200); return new Response('{}') } })
    expect(await run.runCase(mk(1))).toMatchObject({ ran: true, requests: 1 })
    expect(await run.runCase(mk(2))).toMatchObject({ ran: true, requests: 1 })
    expect(lines).toHaveLength(2)
    expect(lines.every(l => l.includes('fixture=error:unknown') && l.includes('attempts=1'))).toBe(true)
    expect(lines.join('\n')).not.toContain('sk-secret')
  })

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
