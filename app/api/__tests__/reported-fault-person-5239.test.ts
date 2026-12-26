// #5239: each of these routes recorded its own fault without saying whose request it was, so the row
// could not be told apart from a stranger's in `error_events`.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const USER = '11111111-1111-4111-8111-111111111111'
const fault = () => new Error('boom')

/** Any repository method the route reaches rejects. */
const repo = new Proxy({}, { get: (_t, key) => (key === 'then' ? undefined : async () => { throw fault() }) })

const reported = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...args: unknown[]) => reported(...args) }))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: USER, isAdmin: true } }) }))
vi.mock('@/lib/data', () => ({ getRepository: async () => repo }))
vi.mock('@/lib/admin', () => ({ requireAdmin: async () => {}, adminErrorResponse: () => null, adminFailureOutcome: () => null }))
vi.mock('@/lib/admin/rate-limit', () => ({ adminRateLimited: () => null }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/admin/claude-token-auth', () => ({
  authorizeAdminRequest: async () => ({ ok: true, via: 'session', userId: USER }),
  requireOwnerSession: async () => ({ ok: true, ownerId: USER }),
  scopeOwnerFor: async () => ({ ok: true, ownerId: USER }),
}))
vi.mock('@/lib/data/postgres/readonly-client', () => ({
  isReadonlyDbConfigured: () => true,
  getReadonlyPool: () => ({}),
  describeReadonlyConnection: () => ({}),
  runScoped: async () => { throw fault() },
}))
vi.mock('@/lib/data/postgres/client', () => ({
  getPool: () => ({ query: async () => ({ rows: [] }) }),
  getDb: () => ({}),
  ensureSchema: async () => {},
}))
vi.mock('@/lib/export/db-snapshot', () => ({
  readTableColumns: async () => { throw fault() },
  checkDrift: () => {},
  getPrimaryKeyColumns: async () => new Map(),
  streamTableRows: async function* () {},
  resolveRequestedTables: () => [],
  bulkWindowFor: () => null,
  quoteIdent: (s: string) => s,
}))
vi.mock('@/lib/auth/session-token', () => ({ googleRefreshTokenFrom: async () => 'refresh' }))
vi.mock('@googleapis/calendar', () => ({
  auth: { OAuth2: class { setCredentials() {} } },
  calendar: () => ({ events: { insert: async () => { throw fault() } } }),
}))

const get = (path: string) => new NextRequest(`http://localhost${path}`)
const send = (method: string, path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
const withId = { params: Promise.resolve({ id: USER }) }

const CASES: [string, () => Promise<Response>][] = [
  ['/api/exercises', async () => (await import('@/app/api/exercises/route')).POST(
    send('POST', '/api/exercises', { name: 'Made Up Press', muscles: [], equipment: ['bodyweight'] }))],
  ['/api/admin/exercises', async () => (await import('@/app/api/admin/exercises/route')).PATCH(
    send('PATCH', '/api/admin/exercises', { id: USER, name: 'Made Up Press', muscles: [], equipment: ['bodyweight'] }))],
  ['/api/admin/db-snapshot', async () => (await import('@/app/api/admin/db-snapshot/route')).GET(get('/api/admin/db-snapshot'))],
  ['/api/admin/db-query', async () => (await import('@/app/api/admin/db-query/route')).GET(get('/api/admin/db-query'))],
  ['/api/log-calendar-event', async () => (await import('@/app/api/log-calendar-event/route')).POST(
    send('POST', '/api/log-calendar-event', { sessionType: 'Made up', startMs: Date.UTC(2026, 0, 5, 12), endMs: Date.UTC(2026, 0, 5, 13), exercises: [] }))],
  ['/api/session-explain/insight', async () => (await import('@/app/api/session-explain/insight/route')).GET()],
  ['/api/workout-data', async () => (await import('@/app/api/workout-data/route')).GET(get('/api/workout-data'))],
  ['/api/workout-sessions/[id]/energy', async () => (await import('@/app/api/workout-sessions/[id]/energy/route')).GET(get('/x'), withId)],
  ['/api/workout-sessions/[id]/recap', async () => (await import('@/app/api/workout-sessions/[id]/recap/route')).GET(get('/x'), withId)],
  ['/api/workout-sessions/[id]/timing', async () => (await import('@/app/api/workout-sessions/[id]/timing/route')).GET(get('/x'), withId)],
]

describe('a route that records its own fault names the signed-in person', () => {
  beforeEach(() => { reported.mockClear() })

  it.each(CASES)('%s', async (url, call) => {
    const res = await call()
    expect(res.status).toBe(500)
    expect(reported).toHaveBeenCalledWith(expect.anything(), { userId: USER, url })
  })
})
