// #4466 / #4502 — the three scan modes (photo, web page, typed text) through the real handler and the
// real logging code: the person leaves while the model is reading, and the call stops, is not retried,
// is not reported, and is logged once as stopped. A provider failure is still a failure. Mocks only.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { APICallError } from 'ai'

const USER_ID = '00000000-0000-4000-8000-000000450202'

const h = vi.hoisted(() => ({
  calls: 0,
  logs: [] as Record<string, unknown>[],
  reported: [] as unknown[],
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
    listFoodItemsByNames: async () => [],
    insertAiCallLog: async (row: Record<string, unknown>) => { h.logs.push(row) },
  }
  return { getRepository: async () => repo, getRepositoryAsync: async () => repo }
})
// The URL mode: the page text never reaches a network.
vi.mock('@/lib/net/safe-fetch', () => ({
  fetchPublicUrl: async () => ({ ok: true, text: '<html><body><h2>Ingredients</h2><ul><li>200g rice</li><li>1 tin beans</li></ul></body></html>', finalUrl: 'https://example.test/r' }),
}))

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const MODES: Array<[string, Record<string, unknown>]> = [
  ['photo', { image: PNG_1PX, mimeType: 'image/png' }],
  ['web page', { url: 'https://example.test/r' }],
  ['typed text', { text: '200g cooked rice with beans' }],
]

async function post(body: Record<string, unknown>, signal: AbortSignal) {
  const { POST } = await import('@/app/api/nutrition/scan/route')
  return POST(new Request('http://localhost/api/nutrition/scan', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  }))
}
const untilAborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError'))))
const overloaded = () => new APICallError({ message: 'overloaded', url: 'https://example.test', requestBodyValues: {}, statusCode: 503 })
const settle = () => new Promise(r => setTimeout(r, 30))

beforeEach(() => { h.calls = 0; h.logs = []; h.reported = [] })

describe.each(MODES)('/api/nutrition/scan, %s mode, when the person leaves (#4466)', (_mode, body) => {
  it('stops the call: 499, one attempt, no error report, one stopped row', async () => {
    const client = new AbortController()
    h.model = signal => { setTimeout(() => client.abort(), 20); return untilAborted(signal) }
    const res = await post(body, client.signal)
    await settle()
    expect(res.status).toBe(499)
    expect(h.calls).toBe(1)
    expect(h.reported).toHaveLength(0)
    expect(h.logs.map(l => [l.section, l.outcome, l.ok])).toEqual([['nutrition-scan', 'stopped', true]])
  })

  it('a provider failure around a leave is still a failure: logged ok = false, not answered 499', async () => {
    const client = new AbortController()
    h.model = async () => { client.abort(); throw overloaded() }
    const res = await post(body, client.signal)
    await settle()
    expect(res.status).not.toBe(499)
    expect(h.calls).toBe(1)
    expect(h.logs.map(l => [l.section, l.outcome, l.ok])).toEqual([['nutrition-scan', 'failed', false]])
    expect(h.reported).toHaveLength(1)
  })
})
