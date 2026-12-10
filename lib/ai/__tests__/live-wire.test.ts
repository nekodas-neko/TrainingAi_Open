// #4504 — the wire guard of the live measurement, proven with a stub `fetch` and a made-up key: no model,
// no network. Every claim is about what LEAVES (what reaches the stub), counted by the stub itself, so the
// guard cannot mark its own homework.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { generateText, stepCountIs, tool } from 'ai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { z } from 'zod'
import { COACH_LOOP_STEPS } from '@/lib/coach/step-limit'
import { AI_SECTIONS } from '@/lib/ai/instrument'
import { REQUEST_CEILING, liveGate, APPROVAL_ISSUE } from './live-harness'
import { installWire, countFileProblem, WireStopError, wireCountFile } from './live-wire'

const dirs: string[] = []
const scratch = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'live-wire-')); dirs.push(d); return d }
const realFetch = globalThis.fetch
const envFor = (dir: string) => ({ LIVE_AI_COUNT_FILE: path.join(dir, 'count.json') })
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

const MODEL = 'https://generativelanguage.googleapis.com/v1beta/models/x:generateContent'
const reply = (status: number, body: unknown = { error: { code: status, message: 'stub' } }, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const okText = { candidates: [{ content: { role: 'model', parts: [{ text: 'hi' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }
const toolCall = { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'lookup', args: { id: 1 } } }] }, finishReason: 'STOP' }], usageMetadata: okText.usageMetadata }

/** Installs `stub` as the fetch underneath, then the guard over it; the stub's own call count is the truth. */
function setup(stub: (n: number, url: string) => Response | Promise<Response>) {
  const dir = scratch()
  const env = envFor(dir)
  let sent = 0
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    sent++
    return stub(sent, typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  }) as typeof fetch
  const wire = installWire({ env, ceiling: REQUEST_CEILING })
  return { wire, env, sent: () => sent, dir }
}

describe('the wire guard', () => {
  it('lets 49 attempts leave and throws the 50th before it is sent, then stays latched', async () => {
    const t = setup(() => reply(200, okText))
    for (let i = 0; i < 49; i++) await fetch(MODEL, { method: 'POST' })
    expect(t.sent()).toBe(49)
    await expect(fetch(MODEL, { method: 'POST' })).rejects.toBeInstanceOf(WireStopError)
    await expect(fetch(MODEL, { method: 'POST' })).rejects.toBeInstanceOf(WireStopError)
    expect(t.sent()).toBe(49)
    expect(t.wire).toMatchObject({})
    expect(t.wire.latched()).toBe(true)
    expect(t.wire.attempts()).toBe(49)
  })

  it('counts an attempt that was refused at the connection, and records no answer for it', async () => {
    const t = setup(() => { throw new TypeError('fetch failed') })
    for (let i = 0; i < 3; i++) await expect(fetch(MODEL, { method: 'POST' })).rejects.toThrow('fetch failed')
    expect(t.wire.attempts()).toBe(3)
    expect(t.wire.statuses()).toEqual([0, 0, 0])
  })

  it('leaves this machine alone (localhost, 127.0.0.1, ::1): not counted, not stopped', async () => {
    const t = setup(() => reply(200, {}))
    for (const u of ['http://localhost:3000/x', 'http://127.0.0.1/x', 'http://[::1]:5433/x', 'http://LOCALHOST/']) for (let i = 0; i < 15; i++) await fetch(u)
    expect(t.sent()).toBe(60)
    expect(t.wire.attempts()).toBe(0)
    expect(t.wire.latched()).toBe(false)
  })

  // Fail closed: every other host is counted, so an unexpected form of the model's host is never free spending.
  const COUNTED: Array<[string, () => RequestInfo | URL]> = [
    ['the exact host', () => MODEL],
    ['a port', () => 'https://generativelanguage.googleapis.com:443/v1beta/x'],
    ['a bare host with no path', () => 'https://generativelanguage.googleapis.com'],
    ['a trailing dot', () => 'https://generativelanguage.googleapis.com./v1beta/x'],
    ['user-info', () => 'https://user:pw@generativelanguage.googleapis.com/v1beta/x'],
    ['a regional host', () => 'https://us-central1-generativelanguage.googleapis.com/v1beta/x'],
    ['an aiplatform host', () => 'https://us-central1-aiplatform.googleapis.com/v1/x'],
    ['http', () => 'http://generativelanguage.googleapis.com/v1beta/x'],
    ['a bare IP', () => 'https://203.0.113.9/x'],
    ['a scheme-less double slash', () => '//generativelanguage.googleapis.com/x'],
    ['a look-alike host', () => 'https://generativelanguage.googleapis.com.evil.example/x'],
    ['an unrelated host', () => 'https://example.com/x'],
    ['a URL object', () => new URL(MODEL)],
    ['a Request object', () => new Request(MODEL, { method: 'POST', body: '{}' })],
  ]
  for (const [name, input] of COUNTED) {
    it(`counts ${name}`, async () => {
      const t = setup(() => reply(200, {}))
      await fetch(input(), { method: 'POST' }).catch(() => {})
      expect(t.wire.attempts()).toBe(1)
    })
  }

  it('refuses every counted form at the ceiling, whatever the host', async () => {
    const t = setup(() => reply(200, {}))
    for (let i = 0; i < 49; i++) await fetch('https://example.com/x')
    for (const [, input] of COUNTED) await expect(fetch(input(), { method: 'POST' })).rejects.toBeInstanceOf(WireStopError)
    expect(t.sent()).toBe(49)
    await fetch('http://127.0.0.1:1/x').catch(() => {}) // this machine is still reachable once latched
  })

  it('100 attempts fired in one tick: exactly 49 leave (the count moves before any await)', async () => {
    const t = setup(async () => { await new Promise(r => setTimeout(r, 5)); return reply(200, okText) })
    const out = await Promise.allSettled(Array.from({ length: 100 }, () => fetch(MODEL, { method: 'POST' })))
    expect(t.sent()).toBe(49)
    expect(out.filter(o => o.status === 'fulfilled')).toHaveLength(49)
    expect(out.filter(o => o.status === 'rejected')).toHaveLength(51)
    expect(t.wire.attempts()).toBe(49)
  })

  it('counts a destination that is not a string, a URL or a Request: whatever fetch would stringify', async () => {
    const t = setup(() => reply(200, okText))
    await fetch({ toString: () => MODEL } as unknown as URL, { method: 'POST' })
    await fetch({ url: MODEL } as unknown as Request)
    await fetch({ toString: () => { throw new Error('unreadable') } } as unknown as URL).catch(() => {})
    expect(t.wire.attempts()).toBe(3)
    expect(t.sent()).toBe(3)
  })

  it('an error reply whose body never ends does not hold the reply back, and is not read as billing', async () => {
    const dir = scratch()
    const endless = () => new Response(new ReadableStream({ start() { /* never enqueues, never closes */ } }), { status: 500 })
    let sent = 0
    globalThis.fetch = (async () => { sent++; return endless() }) as typeof fetch
    const wire = installWire({ env: envFor(dir), ceiling: REQUEST_CEILING, billingReadMs: 50 })
    const started = Date.now()
    const res = await fetch(MODEL, { method: 'POST' })
    expect(res.status).toBe(500)
    expect(Date.now() - started).toBeLessThan(1500)
    expect(wire.billing()).toBe(false)
    expect(wire.latched()).toBe(false)
    await fetch(MODEL, { method: 'POST' })
    expect(sent).toBe(2)
  })

  it('a billing refusal latches the wire at once: nothing more leaves, mid-turn or not', async () => {
    const t = setup(() => reply(429, { error: { code: 429, message: 'Your prepaid credits are depleted. Please manage your billing.' } }))
    await fetch(MODEL, { method: 'POST' })
    expect(t.wire.billing()).toBe(true)
    expect(t.wire.latched()).toBe(true)
    await expect(fetch(MODEL, { method: 'POST' })).rejects.toBeInstanceOf(WireStopError)
    expect(t.sent()).toBe(1)
  })

  it('a plain rate limit does not latch the wire', async () => {
    const t = setup(() => reply(429, { error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).' } }))
    await fetch(MODEL, { method: 'POST' })
    await fetch(MODEL, { method: 'POST' })
    expect(t.wire.latched()).toBe(false)
    expect(t.sent()).toBe(2)
  })

  it('records statuses, and tells a billing refusal from a plain rate limit', async () => {
    let n = 0
    const t = setup(() => (++n === 1
      ? reply(429, { error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).' } })
      : reply(429, { error: { code: 429, message: 'Your prepaid credits are depleted. Please manage your billing.' } })))
    await fetch(MODEL, { method: 'POST' })
    expect(t.wire.statuses()).toEqual([429])
    expect(t.wire.billing()).toBe(false)
    await fetch(MODEL, { method: 'POST' })
    expect(t.wire.statuses()).toEqual([429, 429])
    expect(t.wire.billing()).toBe(true)
  })

  it('does not depend on the cap store, NODE_ENV or a Railway variable', async () => {
    const dir = scratch()
    // A store that is a directory, a Railway variable and production: none of it changes what the wire counts.
    vi.stubEnv('AI_DEV_CALL_LOG_PATH', dir)
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'production')
    vi.stubEnv('NODE_ENV', 'production')
    const t = setup(() => reply(500))
    for (let i = 0; i < 60; i++) await fetch(MODEL, { method: 'POST' }).catch(() => {})
    expect(t.sent()).toBe(49)
    vi.unstubAllEnvs()
  })

  it('writes and reads back its own count file before the first request, and keeps it after', async () => {
    const t = setup(() => reply(200, okText))
    const file = wireCountFile(t.env)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ attempts: 0 })
    await fetch(MODEL, { method: 'POST' })
    await fetch(MODEL, { method: 'POST' })
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ attempts: 2 })
    t.wire.dispose()
    expect(fs.existsSync(file)).toBe(true)
  })

  it('survives into a second invocation: the file closes the gate and a second install refuses', async () => {
    const t = setup(() => reply(200, okText))
    await fetch(MODEL, { method: 'POST' })
    t.wire.dispose()
    expect(countFileProblem(t.env)).toMatch(/Delete it on purpose/)
    expect(() => installWire({ env: t.env, ceiling: REQUEST_CEILING })).toThrow()
    const open = { RUN_LIVE_AI_TESTS: '1', GOOGLE_GENERATIVE_AI_API_KEY: 'made-up', AI_DEV_DAILY_CALL_LIMIT: '50', LIVE_AI_APPROVED_BY_ISSUE: APPROVAL_ISSUE, AI_DEV_CALL_LOG_PATH: path.join(t.dir, 'cap.json'), ...t.env }
    expect(liveGate(open).open).toBe(false)
    fs.unlinkSync(wireCountFile(t.env)) // a person deletes it on purpose
    expect(liveGate(open).open).toBe(true)
  })

  it('takes the larger of its memory and the file: a total written elsewhere counts', async () => {
    const t = setup(() => reply(200, okText))
    await fetch(MODEL, { method: 'POST' })
    fs.writeFileSync(wireCountFile(t.env), JSON.stringify({ attempts: 48 }))
    await fetch(MODEL, { method: 'POST' }) // 49th
    await expect(fetch(MODEL, { method: 'POST' })).rejects.toBeInstanceOf(WireStopError)
    expect(t.sent()).toBe(2)
  })

  it('fails closed when the count file is corrupt, deleted or unwritable mid-run: nothing more is sent', async () => {
    for (const break_ of [
      (f: string) => fs.writeFileSync(f, 'garbage'),
      (f: string) => fs.unlinkSync(f),
      (f: string) => { fs.unlinkSync(f); fs.mkdirSync(f) }, // a directory where the file was: unreadable and unwritable
    ]) {
      const t = setup(() => reply(200, okText))
      await fetch(MODEL, { method: 'POST' })
      break_(wireCountFile(t.env))
      await expect(fetch(MODEL, { method: 'POST' })).rejects.toBeInstanceOf(WireStopError)
      expect(t.sent()).toBe(1)
      expect(t.wire.latched()).toBe(true)
      t.wire.dispose()
    }
  })

  it('once latched, stays latched even if the count file is repaired', async () => {
    const t = setup(() => reply(200, okText))
    await fetch(MODEL, { method: 'POST' })
    fs.writeFileSync(wireCountFile(t.env), 'garbage')
    await expect(fetch(MODEL, { method: 'POST' })).rejects.toBeInstanceOf(WireStopError)
    fs.writeFileSync(wireCountFile(t.env), JSON.stringify({ attempts: 1 }))
    await expect(fetch(MODEL, { method: 'POST' })).rejects.toBeInstanceOf(WireStopError)
    expect(t.sent()).toBe(1)
  })

  it('refuses to install when its file cannot be written, and leaves fetch untouched', () => {
    const dir = scratch()
    const blocker = path.join(dir, 'blocker')
    fs.writeFileSync(blocker, 'x')
    const before = globalThis.fetch
    expect(() => installWire({ env: { LIVE_AI_COUNT_FILE: path.join(blocker, 'c.json') }, ceiling: 49 })).toThrow()
    expect(globalThis.fetch).toBe(before)
  })
})

describe('the guard under the real SDK (retries and a whole Coach turn)', () => {
  const google = createGoogleGenerativeAI({ apiKey: 'made-up-key-not-real' })
  const quick = { 'retry-after-ms': '1' } // the SDK honours this wait, so retries cost no time here

  it('every request answers 500, every step retries: exactly 49 leave, then nothing', async () => {
    const t = setup(() => reply(500, undefined, quick))
    for (let turn = 0; turn < 40; turn++) {
      await generateText({ model: google('x'), prompt: 'hi', maxRetries: AI_SECTIONS.coach.retries }).catch(() => {})
    }
    expect(t.sent()).toBe(49)
    expect(t.wire.attempts()).toBe(49)
    expect(t.wire.statuses().filter(s => s === 500)).toHaveLength(49)
  })

  it('a Coach turn can make 21 requests, and a run of turns still leaves exactly 49', async () => {
    // Each step fails twice, then calls the tool: 3 requests a step, 7 steps, 21 a turn.
    const t = setup(n => ((n - 1) % 3 < 2 ? reply(500, undefined, quick) : reply(200, toolCall)))
    const lookup = tool({ description: 'x', inputSchema: z.object({ id: z.number() }), execute: async () => ({ ok: true }) })
    const turn = () => generateText({ model: google('x'), prompt: 'go', tools: { lookup }, stopWhen: stepCountIs(COACH_LOOP_STEPS), maxRetries: AI_SECTIONS.coach.retries }).catch(() => {})
    await turn()
    expect(t.sent()).toBe(COACH_LOOP_STEPS * (1 + AI_SECTIONS.coach.retries)) // 21: the true worst case of one turn
    await turn()
    expect(t.sent()).toBe(42)
    await turn() // the third turn is cut mid-way at 49
    await turn()
    expect(t.sent()).toBe(49)
    expect(t.wire.latched()).toBe(true)
  }, 30_000)

  it('connection refused on every attempt: counted, and stops at 49', async () => {
    const t = setup(() => { throw new TypeError('fetch failed') })
    for (let turn = 0; turn < 80; turn++) await generateText({ model: google("x"), prompt: "hi", maxRetries: 2 }).catch(() => {})
    expect(t.sent()).toBe(49)
    expect(t.wire.statuses().every(s => s === 0)).toBe(true)
  }, 60_000)
})
