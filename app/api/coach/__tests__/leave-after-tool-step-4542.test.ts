// #4466 — a Coach reply the person left is not generated on. The model is a stub that streams
// slowly and counts the chunks pulled from it: zero real model calls, no key read.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { APICallError } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'

const USER_ID = '00000000-0000-4000-8000-000000454201'

const h = vi.hoisted(() => ({
  pulled: 0,
  cancelled: false,
  modelCalls: 0,
  modelSignal: undefined as AbortSignal | undefined,
  logs: [] as Record<string, unknown>[],
  maxChunks: 60,
  failAfterMs: 0,
  /** With `failAfterMs`: only the first request fails; the SDK's retry is answered. */
  failOnce: false,
  firstByteMs: 0,
}))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER_ID, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => {
  const repo = {
    listInjuries: async () => [],
    getSessionVolumesFrom: async () => [],
    listPersonalRecords: async () => new Map(),
    listRecentPersonalRecords: async () => [],
    insertAiCallLog: async (row: Record<string, unknown>) => { h.logs.push(row) },
  }
  return { getRepositoryAsync: async () => repo, getRepository: async () => repo }
})
vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

const usage = {
  inputTokens: { total: 7, noCache: 7, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 3, text: 3, reasoning: 0 },
}
function stubModel() {
  return new MockLanguageModelV3({
    doStream: async (opts: { abortSignal?: AbortSignal }) => {
      h.modelCalls++
      const call = h.modelCalls
      let i = 0
      return {
        stream: new ReadableStream({
          start(c) {
            opts.abortSignal?.addEventListener('abort', () => {
              try { c.error(new DOMException('This operation was aborted', 'AbortError')) } catch { /* closed */ }
            })
          },
          async pull(c) {
            if (opts.abortSignal?.aborted) return
            if (call === 1) {
              // Step 1: a tool call, finished with its own usage.
              if (i === 0) c.enqueue({ type: 'stream-start', warnings: [] })
              if (i === 1) c.enqueue({ type: 'tool-call', toolCallId: 'c1', toolName: 'getMilestones', input: '{}' })
              if (i === 2) { c.enqueue({ type: 'finish', finishReason: { unified: 'tool-calls', raw: 'tool-calls' }, usage }); c.close() }
            } else {
              // Step 2: slow text; the person leaves in the middle of it.
              if (i === 0) c.enqueue({ type: 'stream-start', warnings: [] })
              if (i === 1) c.enqueue({ type: 'text-start', id: 't' })
              if (i >= 2 && i < 60) { await new Promise(r => setTimeout(r, 5)); c.enqueue({ type: 'text-delta', id: 't', delta: `word${i} ` }) }
              if (i === 60) { c.enqueue({ type: 'text-end', id: 't' }); c.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage }); c.close() }
            }
            i++
          },
        }),
      } as never
    },
  })
}
vi.mock('@ai-sdk/google', () => ({
  google: Object.assign(() => stubModel(), { tools: { googleSearch: () => ({}) } }),
}))

function request(signal?: AbortSignal) {
  return new Request('http://localhost/api/coach', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', parts: [{ type: 'text', text: 'How many workouts so far?' }] }] }),
    ...(signal && { signal }),
  })
}
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))

beforeEach(() => { h.modelCalls = 0; h.logs = [] })

describe('a multi-step Coach turn the person leaves (#4542)', () => {
  // ai@6 streamText: the outer stream's `pull` calls `onAbort` when the signal has fired
  // (dist/index.mjs ~7289-7290), and the inner stream's `flush` still notifies `onFinish` when at
  // least one step was recorded (~7215-7240). So after a finished tool step a leave runs both.
  it('writes one row: stopped, with the finished step\'s tokens', async () => {
    const { POST } = await import('@/app/api/coach/route')
    const client = new AbortController()
    const res = await POST(request(client.signal))
    const reader = res.body!.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (h.modelCalls === 2 && new TextDecoder().decode(value).includes('text-delta')) break
    }
    client.abort()
    await reader.cancel().catch(() => {})
    await settle(300)
    expect(h.modelCalls).toBe(2)
    expect(h.logs).toHaveLength(1)
    expect(h.logs[0]).toMatchObject({ section: 'coach', outcome: 'stopped', ok: true, inputTokens: 7, outputTokens: 3 })
  })
})
