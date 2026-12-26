// These routes caught a fault, printed it to the console and answered 5xx. Nothing reached
// `error_events`, so the fault was invisible to everyone who was not reading the server log.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const USER = '11111111-1111-4111-8111-111111111111'
const KEY = 'made-up-assistant-key'
const QUESTION = 'made up question about last week'
const fault = () => new Error(`boom ${KEY} ${QUESTION}`)

const boom = async () => { throw fault() }
const repo = new Proxy({
  findLiveAssistantKeyByHash: async () => ({ id: 'key-1', userId: USER, areas: [] }),
  getUserById: async () => ({ id: USER, isActive: true, timezone: 'UTC' }),
  touchAssistantKeyLastUsed: async () => {},
} as Record<string, unknown>, { get: (t, key: string) => (key === 'then' ? undefined : t[key] ?? boom) })

const reported = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...args: unknown[]) => reported(...args) }))
vi.mock('@/lib/observability/log-error', () => ({ logError: () => {} }))
vi.mock('@trainingai/shared/logger', async (real) => ({ ...await real<object>(), errorLog: () => {} }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: USER, isAdmin: true } }) }))
vi.mock('@/lib/data', () => ({ getRepository: async () => repo, getRepositoryAsync: async () => repo }))
vi.mock('@/lib/admin', () => ({ requireAdmin: async () => {}, adminErrorResponse: () => null }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), getPool: () => ({}), ensureSchema: boom }))
vi.mock('@/lib/oura-models/constants', () => ({ getStepsDecoderConstants: () => { throw fault() } }))
vi.mock('@/lib/data/postgres/slices/oura', () => ({ VACUUM_FULL_TABLES: { error_events: 'made up' } }))
vi.mock('@/lib/coach/patch', async (real) => ({ ...await real<object>(), CoachPatchSchema: { safeParse: (data: unknown) => ({ success: true, data }) } }))
vi.mock('@/lib/auth/assistant-key-hash', () => ({ hashAssistantKey: () => 'hash' }))
vi.mock('@/lib/assistant/server', () => ({ buildAssistantServer: () => { throw fault() } }))

const get = (path: string) => new NextRequest(`http://localhost${path}`)
const send = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } })

const CASES: [string, number, () => Promise<Response>][] = [
  ['/api/coach/options', 500, async () => (await import('@/app/api/coach/options/route')).GET(get('/api/coach/options?source=sessions'))],
  ['/api/coach/apply/[id]/undo', 500, async () => (await import('@/app/api/coach/apply/[id]/undo/route')).POST(
    send('/x', {}), { params: Promise.resolve({ id: USER }) })],
  ['/api/coach/threads', 500, async () => (await import('@/app/api/coach/threads/route')).GET(get('/api/coach/threads'))],
  ['/api/coach/threads', 500, async () => (await import('@/app/api/coach/threads/route')).POST(
    send('/api/coach/threads', { threadId: null, messages: [] }))],
  ['/api/coach/about', 500, async () => (await import('@/app/api/coach/about/route')).GET(get('/api/coach/about'))],
  ['/api/coach/preview', 500, async () => (await import('@/app/api/coach/preview/route')).POST(send('/api/coach/preview', {}))],
  ['/api/coach/lift-preferences', 500, async () => (await import('@/app/api/coach/lift-preferences/route')).GET(
    get('/api/coach/lift-preferences?names=%5B%22Made%20Up%20Press%22%5D'))],
  ['/api/admin/vacuum', 500, async () => (await import('@/app/api/admin/vacuum/route')).POST(send('/api/admin/vacuum', { table: 'error_events' }))],
  ['/api/oura-ble/decoder-constants', 500, async () => (await import('@/app/api/oura-ble/decoder-constants/route')).GET()],
  ['/api/oura-ble/samples/pack', 500, async () => (await import('@/app/api/oura-ble/samples/pack/route')).POST(send('/x', {}))],
  ['/api/mcp', 503, async () => (await import('@/app/api/mcp/route')).POST(
    send('/api/mcp', { question: QUESTION }, { authorization: `Bearer ${KEY}` }))],
]

describe('a route that catches a fault and answers 5xx records it', () => {
  beforeEach(() => { reported.mockClear() })

  it.each(CASES)('%s', async (url, status, call) => {
    const res = await call()
    expect(res.status).toBe(status)
    expect(reported).toHaveBeenCalledExactlyOnceWith(expect.any(Error), { userId: USER, url })
  })

  it('records neither the assistant key nor the question', async () => {
    await CASES.at(-1)![2]()
    const [err] = reported.mock.calls[0] as [Error]
    const stored = `${err.message}\n${err.stack}\n${String(err.cause)}`
    expect(err.message).toBe('mcp request failed: Error')
    expect(stored).not.toContain(KEY)
    expect(stored).not.toContain(QUESTION)
  })
})
