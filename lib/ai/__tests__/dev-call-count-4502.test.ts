// #4502 — the dev cap counts the requests actually sent. Counting finished steps missed a request the
// SDK sends again itself (`retries: 2` on the Coach) and a step that failed, and the doc said a Coach
// turn was up to 6 requests when the loop runs `COACH_LOOP_STEPS`. A stub model stands in for Gemini:
// nothing leaves the machine.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { APICallError, tool } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'
import { COACH_LOOP_STEPS, COACH_MAX_STEPS, coachStepOverride, coachStopWhen } from '@/lib/coach/step-limit'

const h = vi.hoisted(() => ({ requests: 0, behaviour: (_n: number): 'fail' | 'tool' | 'text' => 'text' }))

vi.mock('@/lib/data', () => ({
  getRepository: async () => ({ insertAiCallLog: async () => {} }),
  getRepositoryAsync: async () => ({ insertErrorEvent: async () => {} }),
}))

const usage = {
  inputTokens: { total: 7, noCache: 7, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 3, text: 3, reasoning: 0 },
}
function stubModel() {
  return new MockLanguageModelV3({
    doStream: async () => {
      const n = ++h.requests
      const what = h.behaviour(n)
      if (what === 'fail') throw new APICallError({ message: 'overloaded', url: 'https://example.test', requestBodyValues: {}, statusCode: 503, isRetryable: true })
      const parts = what === 'tool'
        ? [{ type: 'tool-call', toolCallId: `c${n}`, toolName: 'readThing', input: '{}' }, { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage }]
        : [{ type: 'text-start', id: 't' }, { type: 'text-delta', id: 't', delta: 'ok' }, { type: 'text-end', id: 't' }, { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage }]
      return { stream: new ReadableStream({ start(c) { c.enqueue({ type: 'stream-start', warnings: [] }); for (const p of parts) c.enqueue(p); c.close() } }) } as never
    },
  })
}
vi.mock('@ai-sdk/google', () => ({ google: Object.assign(() => stubModel(), { tools: {} }) }))

let dir: string
let store: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-ai-count-'))
  store = path.join(dir, 'calls.json')
  h.requests = 0
  vi.stubEnv('AI_DEV_CALL_LOG_PATH', store)
  vi.stubEnv('AI_DEV_DAILY_CALL_LIMIT', '100')
})
afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(dir, { recursive: true, force: true })
})
const counted = () => (fs.existsSync(store) ? (JSON.parse(fs.readFileSync(store, 'utf8')) as number[]).length : 0)

async function turn(prompt = 'hi', onStep?: (stepNumber: number) => void) {
  const { loggedStreamText } = await import('../instrument')
  const result = loggedStreamText({ userId: 'u1', section: 'coach' }, {
    prompt,
    tools: { readThing: tool({ description: 'read', inputSchema: z.object({}), execute: async () => 'ok' }) },
    stopWhen: coachStopWhen,
    prepareStep: ({ stepNumber }: { stepNumber: number }) => { onStep?.(stepNumber); return coachStepOverride(stepNumber, 'system') },
  } as never)
  await result.consumeStream()
  return result
}

describe('the dev cap counts the requests actually sent (#4502)', () => {
  it('counts a request the SDK sends again itself', { timeout: 15_000 }, async () => {
    vi.stubEnv('NODE_ENV', 'development')
    // The first request fails with a 503, the SDK's own retry (after its two-second wait) succeeds.
    h.behaviour = n => (n === 1 ? 'fail' : 'text')
    await turn()
    expect(h.requests).toBe(2)
    expect(counted()).toBe(2)
  })

  it('counts every request of a Coach turn that reads until the loop ends: COACH_LOOP_STEPS, one more than COACH_MAX_STEPS', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    // A model that reads on every step it is given a tool for, and writes when it is given none.
    // `coachStepOverride` withholds every tool from step COACH_MAX_STEPS on, so that step writes.
    h.behaviour = () => 'tool'
    await turn('hi', stepNumber => { h.behaviour = () => (stepNumber >= COACH_MAX_STEPS ? 'text' : 'tool') })
    expect(COACH_LOOP_STEPS).toBe(COACH_MAX_STEPS + 1)
    expect(h.requests).toBe(COACH_LOOP_STEPS)
    expect(counted()).toBe(COACH_LOOP_STEPS)
  })

  it('counts the requests of a call that keeps failing, the retries the SDK sends itself included', { timeout: 15_000 }, async () => {
    vi.stubEnv('NODE_ENV', 'development')
    h.behaviour = () => 'fail'
    await turn().catch(() => {})
    // The first request plus the SDK's two retries: all billed, all counted.
    expect(counted()).toBe(h.requests)
    expect(h.requests).toBe(3)
  })

  it('counts nothing in production, by NODE_ENV or by a Railway variable,', async () => {
    h.behaviour = () => 'text'
    vi.stubEnv('NODE_ENV', 'production')
    await turn()
    vi.stubEnv('NODE_ENV', 'development')
    vi.stubEnv('RAILWAY_ENVIRONMENT_NAME', 'production')
    await turn()
    expect(h.requests).toBe(2)
    expect(fs.existsSync(store)).toBe(false)
  })
})
