// #4474 — `ai_call_log.outcome`. Every path that writes a row says how the call ended, files it under
// its own section (no `-stopped` suffix), and keeps `ok` true for ok and stopped, false for failed.
// Mocks only: a stub model stands in for Gemini, nothing leaves the machine.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { APICallError } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'

const logs: Record<string, unknown>[] = []
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({ insertAiCallLog: async (row: Record<string, unknown>) => { logs.push(row) } }),
  getRepositoryAsync: async () => ({ insertErrorEvent: async () => {} }),
}))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const usage = {
  inputTokens: { total: 7, noCache: 7, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 3, text: 3, reasoning: 0 },
}
const h = vi.hoisted(() => ({ finish: 'stop' as string, hang: false, fail: false }))
vi.mock('@ai-sdk/google', () => ({
  google: Object.assign(() => new MockLanguageModelV3({
    doStream: async ({ abortSignal }) => {
      if (h.fail) throw new APICallError({ message: 'bad request', url: 'https://example.test', requestBodyValues: {}, statusCode: 400, isRetryable: false })
      return { stream: new ReadableStream({
        start(c) {
          c.enqueue({ type: 'stream-start', warnings: [] })
          if (h.hang) { abortSignal?.addEventListener('abort', () => c.error(abortSignal.reason)); return }
          c.enqueue({ type: 'text-start', id: 't' }); c.enqueue({ type: 'text-delta', id: 't', delta: 'hi' }); c.enqueue({ type: 'text-end', id: 't' })
          c.enqueue({ type: 'finish', finishReason: { unified: h.finish, raw: h.finish }, usage }); c.close()
        },
      }) } as never
    },
  }), { tools: {} }),
}))

const settle = () => new Promise(r => setTimeout(r, 40))
const shape = () => logs.map(l => [l.section, l.outcome, l.ok])
beforeEach(() => { logs.length = 0; h.finish = 'stop'; h.hang = false; h.fail = false })

describe('withAiLogging writes the outcome (#4474)', () => {
  it('success is ok', async () => {
    const { withAiLogging } = await import('../instrument')
    await withAiLogging({ userId: 'u1', section: 'nutrition-scan' }, async () => ({ usage: { inputTokens: 1, outputTokens: 1 } }))
    await settle()
    expect(shape()).toEqual([['nutrition-scan', 'ok', true]])
  })
  it('a provider failure is failed, ok false', async () => {
    const { withAiLogging } = await import('../instrument')
    await expect(withAiLogging({ userId: 'u1', section: 'nutrition-scan' }, async () => { throw new Error('boom') }, () => false)).rejects.toThrow('boom')
    await settle()
    expect(shape()).toEqual([['nutrition-scan', 'failed', false]])
  })
  it('the person leaving is stopped, under the plain section, ok true', async () => {
    const { withAiLogging } = await import('../instrument')
    const leave = new AbortController()
    const call = withAiLogging({ userId: 'u1', section: 'nutrition-scan', abortSignal: leave.signal }, signal =>
      new Promise<{ usage?: unknown }>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
    setTimeout(() => leave.abort(), 5)
    await expect(call).rejects.toBeDefined()
    await settle()
    expect(shape()).toEqual([['nutrition-scan', 'stopped', true]])
  })
})

describe('loggedStreamText writes the outcome (#4474)', () => {
  const run = async (signal?: AbortSignal) => {
    const { loggedStreamText } = await import('../instrument')
    const result = loggedStreamText({ userId: 'u1', section: 'coach' }, { prompt: 'hi', ...(signal && { abortSignal: signal }) } as never)
    try { await result.consumeStream() } catch { /* an aborted or failed stream rejects: the log row is the assertion */ }
    await settle()
  }
  it('a stream that finishes with an answer is ok', async () => { await run(); expect(shape()).toEqual([['coach', 'ok', true]]) })
  it('a stream that finishes with no answer (#4500) is failed', async () => {
    h.finish = 'other'
    await run()
    expect(shape()).toEqual([['coach', 'failed', false]])
  })
  it('a safety stop (content-filter) is failed', async () => {
    h.finish = 'content-filter'
    await run()
    expect(shape()).toEqual([['coach', 'failed', false]])
  })
  it('a request the provider refuses is failed', async () => {
    h.fail = true
    await run()
    expect(shape()).toEqual([['coach', 'failed', false]])
  })
  it('the person leaving mid-stream is stopped under the plain section', async () => {
    h.hang = true
    const leave = new AbortController()
    setTimeout(() => leave.abort(), 20)
    await run(leave.signal)
    expect(shape()).toEqual([['coach', 'stopped', true]])
  })
})

describe('a dead connection while the reply is read (#4509)', () => {
  it('is failed, ok false', async () => {
    const { streamReadFailureLogger } = await import('../stream-read-failure')
    streamReadFailureLogger({ userId: 'u1', section: 'coach' })(new Error('socket closed'))
    await settle()
    expect(shape()).toEqual([['coach', 'failed', false]])
  })
})
