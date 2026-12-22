// #4820 — does a leave still stop the model when nothing in the test holds the Request?
// In Node a Request follows the client's abort signal through a weak reference. #4819 made the
// other Coach leave tests hold their Requests; this one does not, and forces a collection while the
// reply streams, so it answers whether the route itself keeps the link alive. Mocks only: no key, no real call.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import v8 from 'node:v8'
import vm from 'node:vm'
import { MockLanguageModelV3 } from 'ai/test'
import { waitFor } from '@/lib/ai/__tests__/helpers/wait-for'

const USER_ID = '00000000-0000-4000-8000-000000482001'

const h = vi.hoisted(() => ({
  pulled: 0,
  modelCalls: 0,
  modelSignal: undefined as AbortSignal | undefined,
  logs: [] as Record<string, unknown>[],
}))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER_ID, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => {
  const repo = {
    listInjuries: async () => [],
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
      h.modelSignal = opts.abortSignal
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
            if (i === 0) c.enqueue({ type: 'stream-start', warnings: [] })
            if (i === 1) c.enqueue({ type: 'text-start', id: 't' })
            if (i >= 2 && i < 200) {
              await new Promise(r => setTimeout(r, 5))
              c.enqueue({ type: 'text-delta', id: 't', delta: `word${i} ` })
            }
            if (i === 200) {
              c.enqueue({ type: 'text-end', id: 't' })
              c.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage })
              c.close()
            }
            i++
            h.pulled++
          },
        }),
      } as never
    },
  })
}
vi.mock('@ai-sdk/google', () => ({
  google: Object.assign(() => stubModel(), { tools: { googleSearch: () => ({}) } }),
}))

function collectGarbage() {
  v8.setFlagsFromString('--expose-gc')
  ;(vm.runInNewContext('gc') as () => void)()
}

beforeEach(() => { h.pulled = 0; h.modelCalls = 0; h.modelSignal = undefined; h.logs = [] })

describe('a leave when nothing but the route holds the Request (#4820)', () => {
  it('still aborts the model call and logs one stopped row after a forced collection mid-reply', async () => {
    const { POST } = await import('@/app/api/coach/route')
    const client = new AbortController() // in production the response's close handler holds this
    // The Request is built inside this call and never stored: after POST returns, only the route can hold it.
    const start = () => POST(new Request('http://localhost/api/coach', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', parts: [{ type: 'text', text: 'How is my week going?' }] }] }),
      signal: client.signal,
    }))
    const res = await start()
    const reader = res.body!.getReader()
    for (let n = 0; n < 6; n++) await reader.read()
    for (let n = 0; n < 3; n++) { collectGarbage(); await new Promise(r => setTimeout(r, 10)) }
    client.abort()
    await reader.cancel().catch(() => {})
    await waitFor('the one stopped row', () => h.logs.length >= 1)
    await new Promise(r => setTimeout(r, 100))
    expect(h.modelSignal?.aborted).toBe(true)
    expect(h.modelCalls).toBe(1)
    expect(h.logs.map(l => [l.section, l.outcome, l.ok])).toEqual([['coach', 'stopped', true]])
  })
})
