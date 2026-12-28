// #5228: handlers that read an id from the query string passed a malformed one to the database, which
// answered 500, and several had no rate limit.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const USER = '11111111-1111-4111-8111-111111111111'
const boom = vi.fn(async () => { throw new Error('the database was reached') })
const repo = new Proxy({ reapStaleRedecodeJobs: async () => {} } as Record<string, unknown>,
  { get: (t, key: string) => (key === 'then' ? undefined : t[key] ?? boom) })
const limited = vi.fn<(key: string, limit: number, windowMs: number) => boolean>()

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: USER, isAdmin: true } }) }))
vi.mock('@/lib/data', () => ({ getRepository: async () => repo, getRepositoryAsync: async () => repo }))
vi.mock('@/lib/admin', () => ({ requireAdmin: async () => {}, adminErrorResponse: () => null }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: (k: string, l: number, w: number) => limited(k, l, w) }))

type Handler = (req: NextRequest) => Promise<Response>
const CASES: [string, string, () => Promise<Handler>, string, boolean][] = [
  ['blood-panel', 'DELETE', async () => (await import('@/app/api/blood-panel/route')).DELETE, 'id=not-a-uuid', true],
  ['admin/activity-types', 'DELETE', async () => (await import('@/app/api/admin/activity-types/route')).DELETE, 'id=%00', true],
  ['oura/hr-data', 'GET', async () => (await import('@/app/api/oura/hr-data/route')).GET, 'sessionId=not-a-uuid', true],
  ['nutrition/recent-for-meal', 'GET', async () => (await import('@/app/api/nutrition/recent-for-meal/route')).GET, 'mealTypeId=not-a-uuid', true],
  ['workout/exercise-hr-trend', 'GET', async () => (await import('@/app/api/workout/exercise-hr-trend/route')).GET, 'exerciseId=not-a-uuid', true],
  ['oura-ble/samples/redecode', 'GET', async () => (await import('@/app/api/oura-ble/samples/redecode/route')).GET, 'jobId=1e30', true],
]

beforeEach(() => {
  boom.mockClear()
  limited.mockReset().mockReturnValue(true)
})

describe.each(CASES)('%s %s', (path, method, handler, query) => {
  const call = async () => (await handler())(new NextRequest(`http://localhost/api/${path}?${query}`, { method }))

  it('answers 400 to a malformed id without reading anything by it', async () => {
    expect((await call()).status).toBe(400)
    expect(boom).not.toHaveBeenCalled()
  })

  it('is rate limited', async () => {
    limited.mockReturnValue(false)
    expect((await call()).status).toBe(429)
    expect(boom).not.toHaveBeenCalled()
  })
})
