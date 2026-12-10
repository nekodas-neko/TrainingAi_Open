// #4466 — through the real handler and the real logging code: the person leaves while the model is
// answering, and the call stops, is not retried, is not reported, and is logged once as stopped. An
// error that is NOT the leave is still reported, whether or not they had left. Mocks only.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { APICallError } from 'ai'

const USER_ID = '00000000-0000-4000-8000-000000446602'

const h = vi.hoisted(() => ({
  calls: 0,
  logs: [] as Record<string, unknown>[],
  reported: [] as unknown[],
  // What the stubbed model does once its signal is in hand.
  model: (_signal: AbortSignal): Promise<unknown> => Promise.resolve({ object: {} }),
}))

vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: USER_ID, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: (err: unknown) => { h.reported.push(err) } }))
vi.mock('ai', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  generateObject: vi.fn(async (args: { abortSignal: AbortSignal }) => { h.calls++; return h.model(args.abortSignal) }),
}))
vi.mock('@/lib/data', () => {
  const repo = {
    listExerciseLibrary: async () => [{ id: '1', name: 'Leg Curl', muscles: [{ muscle: 'Hamstrings', role: 'main' }], equipment: ['machine'] }],
    listProgressionStyles: async () => [{ id: 's', name: 'Standard' }],
    listInjuries: async () => [],
    insertAiCallLog: async (row: Record<string, unknown>) => { h.logs.push(row) },
  }
  return { getRepository: async () => repo, getRepositoryAsync: async () => repo }
})

async function post(signal: AbortSignal) {
  const { POST } = await import('@/app/api/builder-chat/route')
  return POST(new Request('http://localhost/api/builder-chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      message: 'swap something',
      program: {
        name: 'p',
        sessions: [{ name: 'Pull', icon: 'dumbbell', exercises: [{ name: 'Leg Curl', exerciseRole: 'accessory', mainMuscles: ['Hamstrings'], secondaryMuscles: [] }] }],
      },
      chatHistory: [],
      equipment: ['machine'],
    }),
    signal,
  }))
}
// Like fetch: the call ends with an abort when its signal fires.
const untilAborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError'))))
const overloaded = () => new APICallError({ message: 'overloaded', url: 'https://example.test', requestBodyValues: {}, statusCode: 503 })
const settle = () => new Promise(r => setTimeout(r, 30))

beforeEach(() => { h.calls = 0; h.logs = []; h.reported = [] })

describe('/api/builder-chat when the person leaves (#4466)', () => {
  it('stops the call: 499, one attempt, no error report, one stopped row', async () => {
    const client = new AbortController()
    // They leave a moment after the model call has started.
    h.model = signal => { setTimeout(() => client.abort(), 20); return untilAborted(signal) }
    const res = await post(client.signal)
    await settle()
    expect(res.status).toBe(499)
    expect(h.calls).toBe(1)
    expect(h.reported).toHaveLength(0)
    expect(h.logs.map(l => [l.section, l.outcome, l.ok])).toEqual([['builder-chat', 'stopped', true]])
  })

  it('a provider failure around a leave is still a failure: logged ok = false, not answered 499', async () => {
    const client = new AbortController()
    h.model = async () => { client.abort(); throw overloaded() }
    const res = await post(client.signal)
    await settle()
    expect(res.status).toBe(500)
    expect(h.calls).toBe(1)
    expect(h.logs.map(l => [l.section, l.outcome, l.ok])).toEqual([['builder-chat', 'failed', false]])
    expect(h.reported).toHaveLength(1)
  })
})
