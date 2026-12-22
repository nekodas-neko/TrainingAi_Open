// #4450 item 5: the Coach turn's first reads (the saved thread, the injuries, the context) started one
// after another. They start together now, and the answers are still taken in the old order. No model
// is called: the stream is a stub.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  log: [] as string[],
  release: { thread: () => {}, context: () => {} },
  threadResult: { ok: true as const, messages: [{ id: 'm', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] } as unknown,
  contextResult: { ok: true as const, block: '' } as unknown,
}))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000445001', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/ai/daily-limit', async orig => ({
  ...(await orig<Record<string, unknown>>()),
  reserveAiCall: async () => { state.log.push('count:start'); return { key: 'test' } },
  releaseAiCall: async () => {},
}))
vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))
vi.mock('@/lib/data', () => ({
  getRepositoryAsync: async () => ({
    listInjuries: async () => { state.log.push('injuries:start'); await Promise.resolve(); state.log.push('injuries:end'); return [] },
  }),
}))
vi.mock('@/lib/coach/turn-messages', () => ({
  resolveTurnMessages: () => {
    state.log.push('thread:start')
    return new Promise(res => { state.release.thread = () => { state.log.push('thread:end'); res(state.threadResult) } })
  },
}))
vi.mock('@/lib/coach/context', async orig => ({
  ...(await orig<Record<string, unknown>>()),
  resolveCoachContext: () => {
    state.log.push('context:start')
    return new Promise(res => { state.release.context = () => { state.log.push('context:end'); res(state.contextResult) } })
  },
}))
vi.mock('ai', async orig => ({ ...(await orig<Record<string, unknown>>()), convertToModelMessages: async () => [] }))
vi.mock('@ai-sdk/google', () => ({ google: { tools: { googleSearch: () => ({}) } } }))
vi.mock('@/lib/ai/instrument', () => ({
  loggedStreamText: () => {
    state.log.push('model')
    return { toUIMessageStream: () => new ReadableStream({ start: c => c.close() }) }
  },
}))

const tick = () => new Promise(r => setTimeout(r, 5))
const post = async (body: unknown) => {
  const { POST } = await import('@/app/api/coach/route')
  return POST(new Request('http://localhost/api/coach', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))
}
const turn = { threadId: '00000000-0000-4000-8000-000000445002', base: { revision: '2026-01-01T00:00:00.000Z', count: 1 }, length: 2, changed: [], append: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }] }
const context = { origin: 'exercise' as const, sessionExerciseId: '00000000-0000-4000-8000-000000445003' }

describe('/api/coach starts its first reads together (#4450)', () => {
  beforeAll(async () => { await import('@/app/api/coach/route') }, 60_000)
  beforeEach(() => { state.log = [] })

  it('does not wait on the thread before reading injuries and the context', async () => {
    const pending = post({ turn, context })
    await tick()
    // All three are under way while the thread read is still open: none was awaited behind another.
    expect(state.log).toEqual(expect.arrayContaining(['thread:start', 'injuries:start', 'context:start']))
    expect(state.log).not.toContain('thread:end')
    state.release.thread(); state.release.context()
    const res = await pending
    expect(res.status).toBe(200)
    // The model starts only after all three are in.
    expect(state.log.indexOf('model')).toBeGreaterThan(Math.max(state.log.indexOf('thread:end'), state.log.indexOf('context:end'), state.log.indexOf('injuries:end')))
  })

  // #4631: the daily count is two database trips; after these reads it would add to the wait.
  it('counts against the daily limit beside them, not after', async () => {
    const pending = post({ turn, context })
    await tick()
    expect(state.log).toContain('count:start')
    expect(state.log).not.toContain('thread:end')
    state.release.thread(); state.release.context()
    expect((await pending).status).toBe(200)
  })

  it('still answers the thread refusal (409) before the context refusal (404), and never leaves a read unhandled', async () => {
    const unhandled: unknown[] = []
    const on = (e: unknown) => { unhandled.push(e) }
    process.on('unhandledRejection', on)
    state.threadResult = { ok: false, reason: 'mismatch' }
    state.contextResult = { ok: false }
    const pending = post({ turn, context })
    await tick()
    state.release.context(); state.release.thread()
    const res = await pending
    await tick()
    process.off('unhandledRejection', on)
    expect(res.status).toBe(409)
    expect(unhandled).toEqual([])
  })

  // The preference read on a lift button's turn also clears expired one-shots (a write), so it must
  // not start for a request the route then refuses.
  const liftTurn = { turn, context, patchDomains: ['lift_preference'], intent: 'lift_too_heavy' }

  it('a refused lift-button turn never starts the context read that writes', async () => {
    state.threadResult = { ok: false, reason: 'mismatch' }
    state.contextResult = { ok: true, block: '' }
    const pending = post(liftTurn)
    await tick()
    expect(state.log).toEqual(expect.arrayContaining(['thread:start', 'injuries:start']))
    expect(state.log).not.toContain('context:start')
    state.release.thread()
    const res = await pending
    await tick()
    expect(res.status).toBe(409)
    expect(state.log).not.toContain('context:start')
  })

  it('an accepted lift-button turn reads the context once the thread is in', async () => {
    state.threadResult = { ok: true, messages: [{ id: 'm', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] }
    state.contextResult = { ok: true, block: '' }
    const pending = post(liftTurn)
    await tick()
    expect(state.log).not.toContain('context:start')
    state.release.thread()
    await tick()
    expect(state.log.indexOf('context:start')).toBeGreaterThan(state.log.indexOf('thread:end'))
    state.release.context()
    const res = await pending
    expect(res.status).toBe(200)
    expect(state.log.filter(l => l === 'context:start')).toHaveLength(1)
  })
})
