// #4504 — the driver for the one-off measurement of the AI features against the real model (#4505).
//
// ⚠️ NOTHING IN THIS FILE MAKES A REQUEST. It decides whether a live run may start (`liveGate`), keeps a
// running total and the stop rules (`LiveRun`), reads a reply as COUNTS (`tallyStream`, `tallyJson`), and
// keeps a response as a fixture only when it is clean (`recordFixture`). The files that spend are
// `coach-turns.live.test.ts` and `routes.live.test.ts`; they run only when every condition in `liveGate`
// holds, and CI never sets them. The same cases run against the fake Gemini in
// `live-cases-fake-model.test.ts`, which is what CI runs.
//
// What is printed is counts and names of tools: never a word of a reply and never a figure from the seed.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { devAiCallLimit } from '@/lib/ai/dev-call-budget'

/** The issue whose owner's yes allows the run. `LIVE_AI_APPROVED_BY_ISSUE` must name it. */
export const APPROVAL_ISSUE = '4505'
/** The most model requests one sitting may make. The dev cap is set to 50; this stays one under it. */
export const REQUEST_CEILING = 49
export const MAX_CAP = 50

type Env = Record<string, string | undefined>
const WINDOW_MS = 24 * 60 * 60 * 1000

// ── The gate ────────────────────────────────────────────────────────────────────

/** Where the cap keeps its count: the same path rule as `lib/ai/dev-call-budget.ts` (a test pins them together). */
export function capStorePath(env: Env = process.env): string {
  return env.AI_DEV_CALL_LOG_PATH?.trim() || path.join(os.tmpdir(), 'trainingai-dev-ai-calls.json')
}

/** Model requests the cap has counted in its 24 hour window. A missing or unreadable store reads as 0. */
export function capCallsInWindow(env: Env = process.env, now: number = Date.now()): number {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(capStorePath(env), 'utf8'))
    if (!Array.isArray(parsed)) return 0
    return parsed.filter((t): t is number => typeof t === 'number' && Number.isFinite(t) && t > now - WINDOW_MS && t <= now).length
  } catch {
    return 0
  }
}

export type Gate = { open: true } | { open: false; reason: string }

/**
 * Whether a live run may start. ALL of these must hold, checked in this order; the first that does not
 * is the one-line reason every case is skipped with:
 *   RUN_LIVE_AI_TESTS=1 · a key · AI_DEV_DAILY_CALL_LIMIT set to 50 or less · LIVE_AI_APPROVED_BY_ISSUE=4505
 *   · for the first file of a run (`first`), the cap's store empty.
 * The second file of a run (`first: false`) cannot require an empty store, because the first file spent
 * into it; the per-case request guard and the cap itself bound it.
 */
export function liveGate(env: Env = process.env, opts: { first: boolean } = { first: true }): Gate {
  if (env.RUN_LIVE_AI_TESTS !== '1') return { open: false, reason: 'RUN_LIVE_AI_TESTS is not 1' }
  if (!env.GOOGLE_GENERATIVE_AI_API_KEY) return { open: false, reason: 'no GOOGLE_GENERATIVE_AI_API_KEY' }
  const raw = env.AI_DEV_DAILY_CALL_LIMIT?.trim()
  if (!raw || !/^\d+$/.test(raw)) return { open: false, reason: 'AI_DEV_DAILY_CALL_LIMIT is not set to a number' }
  if (devAiCallLimit(env) > MAX_CAP) return { open: false, reason: `AI_DEV_DAILY_CALL_LIMIT is above ${MAX_CAP}` }
  if (env.LIVE_AI_APPROVED_BY_ISSUE !== APPROVAL_ISSUE) return { open: false, reason: `LIVE_AI_APPROVED_BY_ISSUE is not ${APPROVAL_ISSUE}` }
  if (opts.first) {
    const used = capCallsInWindow(env)
    if (used > 0) return { open: false, reason: `the cap's store already shows ${used} calls in its window` }
  }
  return { open: true }
}

/** The database name of a connection string, or '' when it cannot be read. */
export function databaseName(url: string | undefined): string {
  // Not `new URL`: the socket form `postgresql://user:pw@/name?host=/tmp` has no host and does not parse.
  const m = /^[a-z]+:\/\/[^/]*\/([^?#]*)/i.exec(url ?? '')
  try { return m ? decodeURIComponent(m[1]) : '' } catch { return '' }
}

/** Refuses the shared development database and any database holding more than one user. Throws; never opens a connection. */
export function assertScratchDatabase(url: string | undefined, userCount: number): void {
  const name = databaseName(url)
  if (!name) throw new Error('live harness: DATABASE_URL names no database')
  if (name === 'trainingai_dev') throw new Error('live harness: refusing to run against trainingai_dev; use a scratch database')
  if (userCount > 1) throw new Error(`live harness: the database holds ${userCount} users; a scratch database has at most one`)
}

// ── Counting what happened ──────────────────────────────────────────────────────

export type ChartOutcome = 'not-called' | 'shown-first-time' | 'shown-after-retitle' | 'refused-words-only' | 'refused-no-answer'

export interface Tally {
  http: number
  accepted: boolean
  /** Counts of stream parts by type. */
  parts: Record<string, number>
  /** Tool calls by tool name. */
  tools: Record<string, number>
  chart: ChartOutcome
  steps: number
  /** An `error` part came down the stream. */
  streamError: boolean
  /** Words the reply had, as a count of text pieces: never the words. */
  textPieces: number
}

const bump = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1 }

/** Reads a UI message stream (server-sent events) to its end and counts it. Keeps no text. */
export async function tallyStream(res: Response): Promise<Tally> {
  const tally: Tally = { http: res.status, accepted: res.ok, parts: {}, tools: {}, chart: 'not-called', steps: 0, streamError: false, textPieces: 0 }
  if (!res.body) return tally
  const names = new Map<string, string>()
  const chartResults: Array<'ok' | 'refused'> = []
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const take = (event: string) => {
    const line = event.split('\n').find(l => l.startsWith('data:'))
    if (!line) return
    const data = line.slice(5).trim()
    if (!data || data === '[DONE]') return
    let part: { type?: string; toolName?: string; toolCallId?: string }
    try { part = JSON.parse(data) } catch { bump(tally.parts, 'unreadable'); return }
    const type = typeof part.type === 'string' ? part.type : 'unknown'
    bump(tally.parts, type)
    if (type === 'start-step') tally.steps++
    if (type === 'error') tally.streamError = true
    if (type === 'text-delta') tally.textPieces++
    if (type === 'tool-input-available' && part.toolName) {
      bump(tally.tools, part.toolName)
      if (part.toolCallId) names.set(part.toolCallId, part.toolName)
    }
    if ((type === 'tool-output-available' || type === 'tool-output-error') && part.toolCallId && names.get(part.toolCallId) === 'renderChart') {
      chartResults.push(type === 'tool-output-available' ? 'ok' : 'refused')
    }
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let at: number
    while ((at = buffer.search(/\r?\n\r?\n/)) >= 0) {
      take(buffer.slice(0, at))
      buffer = buffer.slice(at).replace(/^\r?\n\r?\n/, '')
    }
  }
  if (buffer.trim()) take(buffer)
  tally.chart = chartOutcome(chartResults, tally.textPieces > 0)
  if (tally.streamError) tally.accepted = false
  return tally
}

export function chartOutcome(results: Array<'ok' | 'refused'>, hadWords: boolean): ChartOutcome {
  if (results.length === 0) return 'not-called'
  const shownAt = results.indexOf('ok')
  if (shownAt === 0) return 'shown-first-time'
  if (shownAt > 0) return 'shown-after-retitle'
  return hadWords ? 'refused-words-only' : 'refused-no-answer'
}

/** Counts a JSON answer: the status and how many top-level keys it has. */
export async function tallyJson(res: Response): Promise<Tally & { keys: number }> {
  let keys = 0
  try {
    const body: unknown = await res.json()
    if (body && typeof body === 'object') keys = Object.keys(body).length
  } catch { /* not JSON: zero keys */ }
  return { http: res.status, accepted: res.ok, parts: {}, tools: {}, chart: 'not-called', steps: 0, streamError: false, textPieces: 0, keys }
}

export interface LogRow { section: string; ok: boolean; inputTokens: number | null; outputTokens: number | null; latencyMs: number | null }
export type LogReader = (since: Date) => Promise<LogRow[]>

const sum = (xs: Array<number | null>) => xs.reduce<number>((a, b) => a + (b ?? 0), 0)

// ── Cases and the run ───────────────────────────────────────────────────────────

export type Feature = 'scan' | 'coach' | 'meal-plan' | 'program' | 'exercise'

export interface CaseContext {
  /** Calls a route handler in-process and answers its Response. */
  post(route: RouteKey, body: unknown): Promise<Response>
}

export type RouteKey = 'scan' | 'coach' | 'meal-plan' | 'meal-reroll' | 'program' | 'builder-chat' | 'exercise'

export interface LiveCase {
  /** 1 to 12, the order in #4505. */
  n: number
  id: string
  feature: Feature
  /** The most model requests this case can make, from the section table (a Coach turn: `COACH_LOOP_STEPS` plus the SDK's retries). */
  worstRequests: number
  /** A tool the case expects the model to call, when it expects one. Counted, never asserted: this is a measurement. */
  expectTool?: string
  /** Whether the answer is a UI stream. */
  stream: boolean
  run(ctx: CaseContext): Promise<Response>
}

export interface Meter {
  /** Model requests made so far, in all. */
  used(): number
  /** Statuses Google answered with so far, in order. */
  statuses(): number[]
}

export interface CaseResult {
  n: number
  id: string
  ran: boolean
  skipped?: string
  line?: string
  requests?: number
  /** A 4xx from Google that is not a rate limit: the feature's later cases stop. */
  refusedByGoogle?: boolean
  tally?: Tally
}

/** A refusal from Google: a 4xx that is not a rate limit (429) and not a timeout (408). */
export const isGoogleRefusal = (status: number) => status >= 400 && status < 500 && status !== 429 && status !== 408

export class LiveRun {
  private halted = new Set<Feature>()
  private stopped: string | null = null
  readonly results: CaseResult[] = []

  constructor(private readonly deps: {
    meter: Meter
    readLog: LogReader
    ctx: CaseContext
    print: (line: string) => void
    ceiling?: number
    /** Pause between reads of the log, in ms (tests set 0). */
    logWaitMs?: number
    recorder?: (c: LiveCase, response: Response) => Promise<string | null>
  }) {}

  private ceiling() { return this.deps.ceiling ?? REQUEST_CEILING }

  private skip(c: LiveCase, why: string): CaseResult {
    const r: CaseResult = { n: c.n, id: c.id, ran: false, skipped: why }
    this.deps.print(`[live ${String(c.n).padStart(2, '0')}/12 ${c.id}] skipped: ${why}`)
    this.results.push(r)
    return r
  }

  /** Runs one case (its own `run` makes the request) and prints what came back, as counts. */
  async runCase(c: LiveCase): Promise<CaseResult> {
    if (this.stopped) return this.skip(c, this.stopped)
    if (this.halted.has(c.feature)) return this.skip(c, `${c.feature} stopped after Google refused a request`)
    const used = this.deps.meter.used()
    if (used + c.worstRequests > this.ceiling()) {
      this.stopped = `${used} requests used and this case can make ${c.worstRequests}: it could pass ${this.ceiling()}`
      return this.skip(c, this.stopped)
    }
    const before = this.deps.meter.statuses().length
    const since = new Date()
    const started = Date.now()
    let res: Response
    try {
      res = await c.run(this.deps.ctx)
    } catch {
      res = new Response(JSON.stringify({ error: 'the case threw' }), { status: 500 })
    }
    return this.finish(c, res, before, since, started)
  }

  /** The log rows are written after the answer leaves, so read until the count stops moving (at most about 2 s). */
  private async settledLog(since: Date): Promise<LogRow[]> {
    const wait = this.deps.logWaitMs ?? 200
    let rows: LogRow[] = []
    for (let i = 0; i < 10; i++) {
      const next = await this.deps.readLog(since).catch(() => [] as LogRow[])
      if (i > 0 && next.length === rows.length && next.length > 0) return next
      rows = next
      if (wait > 0) await new Promise(r => setTimeout(r, wait))
    }
    return rows
  }

  private async finish(c: LiveCase, res: Response, before: number, since: Date, started: number): Promise<CaseResult> {
    const recorded = this.deps.recorder ? await this.deps.recorder(c, res.clone()) : null
    const tally = c.stream ? await tallyStream(res) : await tallyJson(res)
    const ms = Date.now() - started
    const statuses = this.deps.meter.statuses().slice(before)
    const refused = statuses.some(isGoogleRefusal)
    if (refused) this.halted.add(c.feature)
    const rows = await this.settledLog(since)
    const requests = statuses.length
    const tools = Object.entries(tally.tools).map(([k, v]) => `${k}:${v}`).join(',') || 'none'
    const line = [
      `[live ${String(c.n).padStart(2, '0')}/12 ${c.id}]`,
      `accepted=${tally.accepted}`,
      `http=${tally.http}`,
      `google=${statuses.join('/') || 'none'}`,
      `requests=${requests}`,
      `tools=${tools}`,
      ...(c.expectTool ? [`expected-tool=${(tally.tools[c.expectTool] ?? 0) > 0}`] : []),
      ...(c.stream ? [`chart=${tally.chart}`, `steps=${tally.steps}`] : []),
      `log-rows=${rows.length}`,
      `log-ok=${rows.filter(r => r.ok).length}`,
      `tokens-in=${sum(rows.map(r => r.inputTokens))}`,
      `tokens-out=${sum(rows.map(r => r.outputTokens))}`,
      `ms=${ms}`,
      ...(refused ? ['google-refused=true'] : []),
      ...(recorded ? [`fixture=${recorded}`] : []),
    ].join(' ')
    this.deps.print(line)
    const result: CaseResult = { n: c.n, id: c.id, ran: true, line, requests, refusedByGoogle: refused, tally }
    this.results.push(result)
    return result
  }
}

// ── The recorder ────────────────────────────────────────────────────────────────

export const FIXTURE_DIR = path.join(process.cwd(), 'lib/ai/__fixtures__/live')

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
// Google API keys, OpenAI-style keys, bearer tokens, and the variable's own name.
const KEY_RES = [/AIza[0-9A-Za-z_-]{20,}/, /\bsk-[0-9A-Za-z_-]{20,}/, /\bBearer\s+[0-9A-Za-z._-]{20,}/i, /GOOGLE_GENERATIVE_AI_API_KEY/, /x-goog-api-key/i]

export interface FixtureSeed { email: string; uuids: ReadonlySet<string> }

/** Why a body must not be kept, or null when it is clean. Names the kind of thing, never the thing. */
export function fixtureRefusal(body: string, seed: FixtureSeed): string | null {
  if (body.toLowerCase().includes(seed.email.toLowerCase())) return 'holds the seed email'
  for (const m of body.match(UUID_RE) ?? []) {
    if (!seed.uuids.has(m.toLowerCase())) return 'holds a uuid that is not in the seed'
  }
  if (KEY_RES.some(re => re.test(body))) return 'matches a key pattern'
  return null
}

export function fixturePath(section: string, caseId: string, dir: string = FIXTURE_DIR): string {
  return path.join(dir, `${section}-${caseId}.json`)
}

/**
 * With `RECORD_AI_FIXTURES=1`, keeps one RESPONSE (never the request, which carries the profile) as
 * `<dir>/<section>-<case>.json`. Returns what was done as a word for the printed line: 'saved',
 * 'refused: <kind>', or null when recording is off.
 */
export async function recordFixture(
  c: { id: string; feature: Feature },
  res: Response,
  seed: FixtureSeed,
  env: Env = process.env,
  dir: string = FIXTURE_DIR,
): Promise<string | null> {
  if (env.RECORD_AI_FIXTURES !== '1') return null
  const body = await res.text()
  const why = fixtureRefusal(body, seed)
  if (why) return `refused:${why.replace(/\s+/g, '-')}`
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(fixturePath(c.feature, c.id, dir), JSON.stringify({ section: c.feature, case: c.id, status: res.status, body }, null, 2) + '\n')
  return 'saved'
}

/** What a scan of the fixture folder finds wrong: one `file: reason` per bad file. An absent or empty folder finds nothing. */
export function scanFixtureDir(dir: string, seed: FixtureSeed): string[] {
  if (!fs.existsSync(dir)) return []
  const problems: string[] = []
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue
    const why = fixtureRefusal(fs.readFileSync(path.join(dir, f), 'utf8'), seed)
    if (why) problems.push(`${f}: ${why}`)
  }
  return problems
}
