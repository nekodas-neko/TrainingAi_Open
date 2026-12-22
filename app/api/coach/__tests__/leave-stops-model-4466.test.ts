// #4466 — a Coach reply the person left is not generated on. The model is a stub that streams
// slowly and counts the chunks pulled from it: zero real model calls, no key read.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import v8 from 'node:v8'
import vm from 'node:vm'
import { APICallError } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { waitFor } from '@/lib/ai/__tests__/helpers/wait-for'

const USER_ID = '00000000-0000-4000-8000-000000446601'

const h = vi.hoisted(() => ({
  pulled: 0,
  cancelled: false,
  modelCalls: 0,
  modelSignal: undefined as AbortSignal | undefined,
  logs: [] as Record<string, unknown>[],
  maxChunks: 60,
  failAfterMs: 0,
  /** The stub's first request has thrown its 503. Tests wait on this, not on a clock. */
  thrown: false,
  /** With `gateFailure`: the 503 is held until the test opens the gate, so "after the person left" is an order, not a race of two timers. */
  gateFailure: false,
  openGate: (() => {}) as () => void,
  gate: Promise.resolve() as Promise<void>,
  /** With `failAfterMs`: only the first request fails; the SDK's retry is answered. */
  failOnce: false,
  firstByteMs: 0,
  /** Only the SDK's retry (the second request) waits this long for its first byte. */
  retryFirstByteMs: 0,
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
      // Like fetch: a request whose signal has fired is never sent, and one waiting for its first
      // byte rejects when the signal fires.
      const gone = () => new DOMException('This operation was aborted', 'AbortError')
      if (opts.abortSignal?.aborted) throw gone()
      const waitMs = h.modelCalls > 1 && h.retryFirstByteMs ? h.retryFirstByteMs : h.firstByteMs
      if (waitMs && !(h.failAfterMs && h.modelCalls === 1)) {
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, waitMs)
          opts.abortSignal?.addEventListener('abort', () => { clearTimeout(t); reject(gone()) })
        })
      }
      if (h.failAfterMs && !(h.failOnce && h.modelCalls > 1)) {
        await (h.gateFailure ? h.gate : new Promise(r => setTimeout(r, h.failAfterMs)))
        h.thrown = true
        throw new APICallError({ message: 'overloaded', url: 'https://example.test', requestBodyValues: {}, statusCode: 503 })
      }
      let i = 0
      // Like the real provider's fetch: when the call's signal fires, the stream ends with an abort.
      const aborted = () => opts.abortSignal?.aborted === true
      return {
        stream: new ReadableStream({
          start(c) {
            opts.abortSignal?.addEventListener('abort', () => {
              h.cancelled = true
              try { c.error(new DOMException('This operation was aborted', 'AbortError')) } catch { /* closed */ }
            })
          },
          async pull(c) {
            if (aborted()) return
            if (i === 0) c.enqueue({ type: 'stream-start', warnings: [] })
            if (i === 1) c.enqueue({ type: 'text-start', id: 't' })
            if (i >= 2 && i < h.maxChunks) {
              // A slow model: a chunk every few ms. Chunks are only pulled while someone reads.
              await new Promise(r => setTimeout(r, 5))
              c.enqueue({ type: 'text-delta', id: 't', delta: `word${i} ` })
            }
            if (i === h.maxChunks) {
              c.enqueue({ type: 'text-end', id: 't' })
              c.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage })
              c.close()
            }
            i++
            h.pulled++
          },
          cancel() { h.cancelled = true },
        }),
      } as never
    },
  })
}
vi.mock('@ai-sdk/google', () => ({
  google: Object.assign(() => stubModel(), { tools: { googleSearch: () => ({}) } }),
}))

// Node's Request follows the signal it is given through a weak reference: once nothing holds the
// Request, a garbage collection can drop that link and `client.abort()` never reaches `req.signal`
// (the route then retries as if the person were still there). Next.js holds the request for the life
// of the connection; here every one is kept until the test ends, so the leave cannot depend on GC timing.
const liveRequests: Request[] = []
function request(signal?: AbortSignal) {
  const req = new Request('http://localhost/api/coach', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', parts: [{ type: 'text', text: 'How is my week going?' }] }] }),
    ...(signal && { signal }),
  })
  liveRequests.push(req)
  return req
}
/** A full garbage collection, whether or not the process was started with --expose-gc. */
function collectGarbage() {
  v8.setFlagsFromString('--expose-gc')
  ;(vm.runInNewContext('gc') as () => void)()
}
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))

beforeEach(() => {
  liveRequests.length = 0
  h.pulled = 0; h.cancelled = false; h.modelCalls = 0; h.modelSignal = undefined; h.logs = []; h.maxChunks = 60; h.failAfterMs = 0; h.thrown = false; h.gateFailure = false; h.failOnce = false; h.firstByteMs = 0; h.retryFirstByteMs = 0
})

describe('the Coach reply the person leaves (#4466)', () => {
  it('stops pulling from the model, and logs one call that did not complete', async () => {
    const { POST } = await import('@/app/api/coach/route')
    const client = new AbortController()
    const req = request(client.signal)
    const res = await POST(req)
    const reader = res.body!.getReader()
    for (let n = 0; n < 6; n++) await reader.read() // the first chunks reach the phone
    const pulledAtLeave = h.pulled
    // What Next.js does on a disconnect: aborts the request's signal and cancels the body.
    client.abort()
    await reader.cancel().catch(() => {})
    await waitFor('the one stopped row', () => h.logs.length >= 1)
    await settle(50) // a late pull or a second row would land here; the row above is what proves the stop happened
    expect(h.pulled - pulledAtLeave).toBeLessThanOrEqual(3)
    expect(h.modelSignal?.aborted).toBe(true)
    expect(h.logs).toHaveLength(1)
    // One row, its own section, outcome stopped, and `ok` still true: the release check counts failures.
    expect(h.logs[0]).toMatchObject({ section: 'coach', outcome: 'stopped', ok: true })
  })

  it('does not retry a call that fails after the person left', { timeout: 10_000 }, async () => {
    // The provider answers a retryable 503, but only once the person is gone: the SDK's own retry
    // (the Coach keeps its default of two) must not send the request again.
    h.failAfterMs = 1
    h.gateFailure = true
    h.gate = new Promise<void>(r => { h.openGate = r })
    const { POST } = await import('@/app/api/coach/route')
    const client = new AbortController()
    const res = await POST(request(client.signal))
    const reader = res.body!.getReader()
    const firstRead = reader.read().catch(() => {})
    // The request is out and the provider has not answered: the person leaves, and only then does the 503 come.
    await waitFor('the model request to be sent', () => h.modelCalls >= 1)
    client.abort()
    h.openGate()
    await waitFor('the provider to have thrown', () => h.thrown)
    await firstRead
    await reader.cancel().catch(() => {})
    await waitFor('the failed row', () => h.logs.length >= 1)
    // The SDK waits two seconds before its first retry. That wait is the thing under test (no retry may
    // follow), so look after it would have ended: a fixed lower bound for something that must NOT happen.
    await settle(2300)
    expect(h.modelCalls).toBe(1)
    // #4474. The provider's 503 is a failure whether or not the person had left: one row, `failed`.
    expect(h.logs.map(l => [l.section, l.outcome, l.ok])).toEqual([['coach', 'failed', false]])
  })

  it('records failed, not stopped, when the provider erred and the person left in the wait before the retry (#4474)', { timeout: 10_000 }, async () => {
    h.failAfterMs = 20
    const { POST } = await import('@/app/api/coach/route')
    const client = new AbortController()
    const res = await POST(request(client.signal))
    const reader = res.body!.getReader()
    const firstRead = reader.read().catch(() => {})
    // The 503 arrives; the SDK then waits about two seconds. They leave in that wait: as soon as the stub
    // has thrown, not at a fixed time that a loaded machine can overtake.
    await waitFor('the provider to have thrown', () => h.thrown)
    client.abort()
    await firstRead
    await reader.cancel().catch(() => {})
    await waitFor('the failed row', () => h.logs.length >= 1)
    // No retry may follow: the retry delay is the thing under test, so look after it would have ended.
    await settle(2300)
    expect(h.modelCalls).toBe(1)
    expect(h.logs.map(l => [l.section, l.outcome, l.ok])).toEqual([['coach', 'failed', false]])
  })

  it('a leave still stops the retry after a garbage collection ran while the request waited (#4696)', { timeout: 10_000 }, async () => {
    // On a loaded machine a collection lands between the 503 and the leave. Node's Request follows the
    // client's signal through a weak reference, so a Request nothing holds stops passing the abort on and
    // the SDK retries as if the person were still there ("expected 3 to be 1"). The test holds the Request
    // (`liveRequests`); this forces the collection that used to drop the link, every time, not by chance.
    h.failAfterMs = 20
    const { POST } = await import('@/app/api/coach/route')
    const client = new AbortController()
    const res = await POST(request(client.signal))
    const reader = res.body!.getReader()
    const firstRead = reader.read().catch(() => {})
    await waitFor('the provider to have thrown', () => h.thrown)
    collectGarbage()
    await settle(10)
    collectGarbage()
    client.abort()
    await firstRead
    await reader.cancel().catch(() => {})
    await waitFor('the failed row', () => h.logs.length >= 1)
    await settle(2300)
    expect(h.modelCalls).toBe(1)
    expect(h.logs.map(l => [l.section, l.outcome, l.ok])).toEqual([['coach', 'failed', false]])
  })

  it('a provider error the retry got past, then a leave mid-reply, is a plain stop (#4474)', { timeout: 10_000 }, async () => {
    h.failAfterMs = 20
    h.failOnce = true
    const { POST } = await import('@/app/api/coach/route')
    const client = new AbortController()
    const res = await POST(request(client.signal))
    const reader = res.body!.getReader()
    // The 503 at about 20 ms, the SDK's retry about two seconds later, then text: they leave during it.
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (h.modelCalls === 2 && new TextDecoder().decode(value).includes('text-delta')) break
    }
    client.abort()
    await reader.cancel().catch(() => {})
    await waitFor('the stopped row', () => h.logs.length >= 1)
    await settle(100) // a second row or a third call would land here
    expect(h.modelCalls).toBe(2)
    expect(h.logs.map(l => [l.section, l.outcome, l.ok])).toEqual([['coach', 'stopped', true]])
  })

  it('a leave while the retry waits for its first byte, after a provider error, is failed, one row (#4542)', { timeout: 15_000 }, async () => {
    // A 503, then the SDK's retry is sent (about two seconds later) and is slow to answer. The person
    // leaves in that wait. The retry was sent and not answered, so nothing cleared the earlier
    // attempt's provider error: it is a failure, as in the wait before the retry, not a plain stop.
    h.failAfterMs = 20
    h.failOnce = true
    h.retryFirstByteMs = 5000
    const { POST } = await import('@/app/api/coach/route')
    const client = new AbortController()
    const res = await POST(request(client.signal))
    const reader = res.body!.getReader()
    const started = Date.now()
    while (h.modelCalls < 2 && Date.now() - started < 6000) await new Promise(r => setTimeout(r, 20))
    expect(h.modelCalls).toBe(2) // the retry is out and waiting
    client.abort()
    await reader.read().catch(() => {})
    await reader.cancel().catch(() => {})
    await waitFor('the failed row', () => h.logs.length >= 1)
    await settle(100)
    expect(h.modelCalls).toBe(2)
    expect(h.logs.map(l => [l.section, l.outcome, l.ok])).toEqual([['coach', 'failed', false]])
  })

  it('a request that was already gone makes no more than the one start, and logs once', async () => {
    const client = new AbortController()
    client.abort()
    const { POST } = await import('@/app/api/coach/route')
    await POST(request(client.signal))
    // The body is not read to its end: after an abort it stays open until the server cancels it, which
    // Next.js does when the connection closes.
    await settle(300)
    await settle(100)
    expect(h.modelCalls).toBeLessThanOrEqual(1)
    expect(h.pulled).toBeLessThanOrEqual(3)
    expect(h.logs).toHaveLength(1)
    for (const l of h.logs) expect(l).toMatchObject({ section: 'coach', outcome: 'stopped', ok: true })
  })

  it('a leave before the model has sent anything is one stopped row, and no retry', async () => {
    h.firstByteMs = 300
    const { POST } = await import('@/app/api/coach/route')
    const client = new AbortController()
    const res = await POST(request(client.signal))
    const reader = res.body!.getReader()
    const read = reader.read().catch(() => {})
    // Once the request is with the model and before its first byte, not after a fixed wait: a leave
    // while the request is still being counted sends nothing at all (#4631).
    await waitFor('the request to reach the model', () => h.modelCalls === 1)
    client.abort()
    await read
    await reader.cancel().catch(() => {})
    await settle(2600)
    expect(h.modelCalls).toBe(1)
    expect(h.logs.map(l => [l.section, l.outcome])).toEqual([['coach', 'stopped']])
  }, 10_000)

  it('a reply that runs to the end is unchanged: one ok row, the whole stream', async () => {
    h.maxChunks = 8
    const { POST } = await import('@/app/api/coach/route')
    const res = await POST(request(new AbortController().signal))
    const text = await res.text()
    await settle(50)
    expect(text).toContain('word2')
    expect(text).toContain('"type":"finish"')
    expect(h.logs).toHaveLength(1)
    expect(h.logs[0]).toMatchObject({ section: 'coach', ok: true, inputTokens: 7, outputTokens: 3 })
  })
})
