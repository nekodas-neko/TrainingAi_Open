// #4466 — a model call whose answer only goes back to the person who asked stops when they leave:
// it is not retried, not logged as a provider failure, and the deadline still applies. Mocks only.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { APICallError } from 'ai'
import { readFileSync } from 'node:fs'
import { withAiLogging } from '@/lib/ai/instrument'
import { AiTimeoutError } from '@/lib/ai/deadline'
import { reportServerError } from '@/lib/observability'

const logs: Record<string, unknown>[] = []
vi.mock('@/lib/data', () => {
  const repo = { insertAiCallLog: async (row: Record<string, unknown>) => { logs.push(row) } }
  return { getRepository: async () => repo }
})
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

const meta = (abortSignal?: AbortSignal) => ({ section: 'nutrition-scan' as const, userId: 'u-4466', ...(abortSignal && { abortSignal }) })
const settle = () => new Promise(r => setTimeout(r, 30))
const overloaded = () => new APICallError({ message: 'overloaded', url: 'https://example.test', requestBodyValues: {}, statusCode: 503 })

beforeEach(() => { logs.length = 0; vi.mocked(reportServerError).mockClear() })

describe('a call the person leaves (#4466)', () => {
  it('hands the call a signal that fires when they leave, and logs one stopped row, not a failure', async () => {
    const leave = new AbortController()
    let seen: AbortSignal | undefined
    const call = withAiLogging(meta(leave.signal), signal => {
      seen = signal
      return new Promise<{ usage?: unknown }>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    })
    setTimeout(() => leave.abort(), 5)
    await expect(call).rejects.toMatchObject({ name: 'AbortError' })
    await settle()
    expect(seen?.aborted).toBe(true)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ section: 'nutrition-scan', outcome: 'stopped', ok: true })
  })

  it('does not retry a provider error that arrives after they left, and still logs it as a failure', async () => {
    const leave = new AbortController()
    const fn = vi.fn(async () => { leave.abort(); throw overloaded() })
    await expect(withAiLogging(meta(leave.signal), fn)).rejects.toMatchObject({ statusCode: 503 })
    await settle()
    expect(fn).toHaveBeenCalledTimes(1)
    // The provider failed; the person leaving as well does not make that a stop.
    expect(logs.map(l => [l.section, l.outcome])).toEqual([['nutrition-scan', 'failed']])
  })

  it('does not start the retry when they leave during the wait before it', async () => {
    const leave = new AbortController()
    const fn = vi.fn(async () => { throw overloaded() })
    const call = withAiLogging(meta(leave.signal), fn, undefined, 30_000)
    // The first attempt fails at once; the wait before the retry is at least a second.
    setTimeout(() => leave.abort(), 200)
    await expect(call).rejects.toMatchObject({ statusCode: 503 })
    await settle()
    expect(fn).toHaveBeenCalledTimes(1)
    expect(logs.map(l => [l.section, l.outcome])).toEqual([['nutrition-scan', 'failed']])
    // Reported once, and as the provider's error, never as the person leaving.
    expect(vi.mocked(reportServerError).mock.calls.map(c => (c[0] as { statusCode?: number }).statusCode)).toEqual([503])
  })

  it('a leave during the retry itself is a stop, and is not reported', async () => {
    const leave = new AbortController()
    let attempt = 0
    const fn = vi.fn((signal: AbortSignal) => {
      if (++attempt === 1) return Promise.reject(overloaded())
      // The retry is under way when they go.
      setTimeout(() => leave.abort(), 20)
      return new Promise<{ usage?: unknown }>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    })
    await expect(withAiLogging(meta(leave.signal), fn, undefined, 30_000)).rejects.toMatchObject({ name: 'AbortError' })
    await settle()
    expect(fn).toHaveBeenCalledTimes(2)
    expect(logs.map(l => [l.section, l.outcome])).toEqual([['nutrition-scan', 'stopped']])
    expect(reportServerError).not.toHaveBeenCalled()
  })

  it('makes no request at all for someone who had already left', async () => {
    const leave = new AbortController()
    leave.abort()
    const fn = vi.fn(async () => ({ usage: {} }))
    await expect(withAiLogging(meta(leave.signal), fn)).rejects.toMatchObject({ name: 'AbortError' })
    await settle()
    expect(fn).not.toHaveBeenCalled()
    expect(logs.map(l => [l.section, l.outcome])).toEqual([['nutrition-scan', 'stopped']])
    expect(reportServerError).not.toHaveBeenCalled()
  })

  it('a deadline that runs out after they left is still a failure', async () => {
    const leave = new AbortController()
    // A call that ignores its signal, so only the deadline ends it.
    const call = withAiLogging(meta(leave.signal), () => new Promise<{ usage?: unknown }>(() => {}), undefined, 60)
    setTimeout(() => leave.abort(), 10)
    await expect(call).rejects.toBeInstanceOf(AiTimeoutError)
    await settle()
    expect(logs.map(l => [l.section, l.outcome])).toEqual([['nutrition-scan', 'failed']])
  })

  it('without the person leaving, a retryable error is retried once and a failure is still ok = false', async () => {
    const fn = vi.fn(async () => { throw overloaded() })
    await expect(withAiLogging(meta(new AbortController().signal), fn, undefined, 30_000)).rejects.toBeTruthy()
    await settle()
    expect(fn).toHaveBeenCalledTimes(2)
    expect(logs.map(l => [l.section, l.outcome])).toEqual([['nutrition-scan', 'failed']])
  })

  it('the deadline still applies, and is a failure, not a stop', async () => {
    const call = withAiLogging(meta(new AbortController().signal), () => new Promise<{ usage?: unknown }>(() => {}), undefined, 20)
    await expect(call).rejects.toBeInstanceOf(AiTimeoutError)
    await settle()
    expect(logs.map(l => [l.section, l.outcome])).toEqual([['nutrition-scan', 'failed']])
  })

  it('a call with no signal of its own runs to its end whoever else left, and logs one ok row', async () => {
    const elsewhere = new AbortController()
    elsewhere.abort()
    const fn = vi.fn(async () => ({ usage: { inputTokens: 5, outputTokens: 2 } }))
    await withAiLogging(meta(), fn)
    await settle()
    expect(fn).toHaveBeenCalledTimes(1)
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ section: 'nutrition-scan', ok: true, inputTokens: 5, outputTokens: 2 })
  })
})

describe('which model routes take the request signal (#4466)', () => {
  const takes = (file: string) => /abortSignal:\s*req\.signal/.test(readFileSync(file, 'utf8'))

  // Their answer goes back to the person who asked and nothing on the server keeps it.
  it.each([
    'app/api/nutrition/scan/route.ts',
    'app/api/generate-program/route.ts',
    'app/api/builder-chat/route.ts',
    'app/api/exercises/generate/route.ts',
    'app/api/nutrition/meal-plans/generate/route.ts',
    'app/api/nutrition/meal-plans/generate/meal/route.ts',
  ])('%s stops with the person', file => { expect(takes(file)).toBe(true) })

  // #4820: the Coach's model call takes a signal the route owns, fed by `req.signal` and by the response
  // stream's cancel(), so a collected Request cannot lose a leave.
  it('app/api/coach/route.ts stops with the person, through its own signal', () => {
    const src = readFileSync('app/api/coach/route.ts', 'utf8')
    expect(/abortSignal:\s*left\.signal/.test(src)).toBe(true)
    expect(src).toContain("req.signal.addEventListener('abort'")
    expect(/cancel\(reason\)\s*\{\s*left\.abort/.test(src)).toBe(true)
  })

  // The meal top-up runs inside the two meal-plan requests and takes their signal through its context.
  it('the meal top-up stops with the request it is part of', () => {
    expect(/abortSignal:\s*ctx\.abortSignal/.test(readFileSync('lib/nutrition/meal-top-up.ts', 'utf8'))).toBe(true)
    for (const file of ['app/api/nutrition/meal-plans/generate/route.ts', 'app/api/nutrition/meal-plans/generate/meal/route.ts']) {
      expect(readFileSync(file, 'utf8').match(/abortSignal:\s*req\.signal/g)?.length, file).toBe(2)
    }
  })

  // Their result is kept, shared or needed next whether or not the person waits.
  it.each([
    'app/api/ai-periodization/session/[sessionId]/prescribe/route.ts',
    'app/api/ai-periodization/session/[sessionId]/warm/route.ts',
    'app/api/workout-data/route.ts',
    'packages/shared/src/ai-periodization/generate-prescription.ts',
  ])('%s does not', file => { expect(takes(file)).toBe(false) })
})
