// #4508 and #4509 — the Coach's two stream failures, through the real SDK with a fake Gemini `fetch`.
// Zero real model calls.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { gemini, rateLimited, billing429, serverError, streamCutInToolCall, text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { recordingRepository } from '@/lib/ai/__tests__/helpers/recording-repository'
import { AI_SECTIONS } from '@/lib/ai/instrument'
import { AI_PAUSED_MESSAGE } from '@/lib/ai-paused-notice'
import { AI_PAUSED_SIGNAL_PREFIX } from '@/lib/ai/provider-paused'
import { withReadFailure } from '@/lib/coach/step-limit'

vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4508', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const reportServerError = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))

const logs: Array<{ section: string; ok: boolean }> = []
const recorded = recordingRepository(() => ({
  listInjuries: async () => [],
  insertAiCallLog: async (row: { section: string; ok: boolean }) => { logs.push(row) },
}), ['listInjuries'])
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => recorded.repo, getRepository: async () => recorded.repo }))
vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))

import { POST } from '@/app/api/coach/route'

const ask = (signal?: AbortSignal) => POST(new Request('http://localhost/api/coach', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ messages: [{ role: 'user', parts: [{ type: 'text', text: 'How is my week going?' }] }] }),
  ...(signal && { signal }),
})) as Promise<Response>

/** Fake only the timers the SDK's backoff waits on, and pump them, so a retried call does not take seconds. */
async function fast<T>(run: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const pump = setInterval(() => vi.advanceTimersByTime(1000), 1)
  try { return await run() } finally { clearInterval(pump); vi.useRealTimers() }
}
const failureReports = () => reportServerError.mock.calls.filter(([e]) => !(e instanceof Error && e.message.startsWith(AI_PAUSED_SIGNAL_PREFIX)))

beforeEach(() => { reportServerError.mockClear(); gemini.reset(); logs.length = 0; recorded.reset() })

describe('#4508: how many times the Coach asks Google', () => {
  it('a billing 429 is asked once, answered with the paused notice, logged once and reported once with the user', () => fast(async () => {
    gemini.script(billing429())
    const body = await (await ask()).text()
    expect(gemini.requests).toHaveLength(1)
    expect(body).toContain(AI_PAUSED_MESSAGE)
    await vi.waitFor(() => expect(logs).toHaveLength(1))
    expect(logs[0]).toMatchObject({ section: 'coach', ok: false })
    expect(failureReports()).toHaveLength(1)
    expect(failureReports()[0][1]).toMatchObject({ userId: 'u-4508' })
  }))

  it('a plain rate limit keeps its retries', () => fast(async () => {
    gemini.script(rateLimited(1))
    await (await ask()).text()
    expect(gemini.requests).toHaveLength(1 + AI_SECTIONS.coach.retries)
    await vi.waitFor(() => expect(logs).toHaveLength(1))
    expect(logs[0]).toMatchObject({ ok: false })
    expect(failureReports()).toHaveLength(1)
  }))

  it('a 500 keeps its retries', () => fast(async () => {
    gemini.script(serverError())
    await (await ask()).text()
    expect(gemini.requests).toHaveLength(1 + AI_SECTIONS.coach.retries)
    await vi.waitFor(() => expect(logs).toHaveLength(1))
    expect(failureReports()).toHaveLength(1)
  }))

  it('a rate limit that clears on the second request still answers', () => fast(async () => {
    gemini.script(rateLimited(1), text('Back again.'))
    const body = await (await ask()).text()
    expect(gemini.requests).toHaveLength(2)
    expect(body).toContain('Back again.')
  }))
})

describe('#4509: a connection that dies in the middle of the reply', () => {
  it('ends the stream with an error part, one failed row, one report with the user', async () => {
    gemini.script(streamCutInToolCall())
    const res = await ask(new AbortController().signal)
    const body = await res.text() // does not reject
    expect(body).toContain('"type":"error"')
    expect(body.trimEnd().endsWith('data: [DONE]')).toBe(true)
    await vi.waitFor(() => expect(logs).toHaveLength(1))
    expect(logs[0]).toMatchObject({ section: 'coach', ok: false })
    expect(failureReports()).toHaveLength(1)
    expect(failureReports()[0][1]).toMatchObject({ userId: 'u-4508' })
    expect(gemini.requests).toHaveLength(1)
  })
})

describe('withReadFailure: a dead connection and a person who left are different', () => {
  const dying = (death: () => unknown = () => new TypeError('terminated')) => {
    let sent = false
    return new ReadableStream<{ type: string }>({
      pull(c) { if (!sent) { sent = true; c.enqueue({ type: 'start' }) } else c.error(death()) },
    })
  }
  const drain = async (s: ReadableStream<unknown>) => {
    const out: unknown[] = []
    const r = s.getReader()
    for (;;) { const { done, value } = await r.read(); if (done) return out; out.push(value) }
  }

  it('a failed read with the request still open becomes an error part and is handed to onFailure once', async () => {
    const onFailure = vi.fn(() => 'An error occurred.')
    const out = await drain(withReadFailure(dying(), { signal: new AbortController().signal, onFailure }))
    expect(out).toEqual([{ type: 'start' }, { type: 'error', errorText: 'An error occurred.' }])
    expect(onFailure).toHaveBeenCalledTimes(1)
  })

  it('a read that fails with the abort itself (the person left) is not logged and fails as before', async () => {
    for (const leave of ['reason', 'AbortError', 'ResponseAborted'] as const) {
      const onFailure = vi.fn(() => 'An error occurred.')
      const gone = new AbortController()
      const s = withReadFailure(dying(() => {
        if (leave === 'reason') return gone.signal.reason
        return Object.assign(new Error('gone'), { name: leave })
      }), { signal: gone.signal, onFailure })
      gone.abort()
      await expect(drain(s), leave).rejects.toBeDefined()
      expect(onFailure, leave).not.toHaveBeenCalled()
    }
  })

  it('a connection that dies as the person leaves is still a failure: logged once, not hidden by the leave', async () => {
    const onFailure = vi.fn(() => 'An error occurred.')
    const gone = new AbortController()
    const s = withReadFailure(dying(), { signal: gone.signal, onFailure })
    gone.abort()
    expect(await drain(s)).toEqual([{ type: 'start' }, { type: 'error', errorText: 'An error occurred.' }])
    expect(onFailure).toHaveBeenCalledTimes(1)
  })

  it('an abort error with the request still open is a failure, not a leave', async () => {
    const onFailure = vi.fn(() => 'An error occurred.')
    const s = withReadFailure(dying(() => Object.assign(new Error('gone'), { name: 'AbortError' })), { signal: new AbortController().signal, onFailure })
    expect(await drain(s)).toEqual([{ type: 'start' }, { type: 'error', errorText: 'An error occurred.' }])
    expect(onFailure).toHaveBeenCalledTimes(1)
  })
})
