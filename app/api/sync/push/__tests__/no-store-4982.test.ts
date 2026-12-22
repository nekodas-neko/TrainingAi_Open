// #4982: every answer of the push route carries `private, no-store`, whichever branch gave it.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  CUT_OFF: Symbol('cut-off'),
  auth: vi.fn(),
  rateLimit: vi.fn(),
  retryAfter: vi.fn(() => 35),
  barrier: vi.fn(),
}))
vi.mock('@/auth', () => ({ auth: h.auth }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: h.rateLimit, rateLimitRetryAfterSeconds: h.retryAfter }))
vi.mock('@/lib/data/postgres/user-write-barrier', () => ({ CUT_OFF: h.CUT_OFF, withUserWriteBarrier: h.barrier }))
vi.mock('@/lib/data', () => ({ getRepository: async () => ({}) }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn() }))
vi.mock('@/lib/native-builds/record-sighting', () => ({ recordNativeBuildSighting: vi.fn() }))

import { NextRequest } from 'next/server'
import { POST } from '../route'

const push = (body = JSON.stringify({ mutations: [] })) =>
  POST(new NextRequest('http://localhost/api/sync/push', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
  }))

beforeEach(() => {
  h.auth.mockReset().mockResolvedValue({ user: { id: 'u1', timezone: 'Australia/Brisbane' } })
  h.rateLimit.mockReset().mockReturnValue(true)
  h.barrier.mockReset().mockResolvedValue({ processed: 0, errors: [] })
})

const cases: Array<[string, number, () => Promise<Response>]> = [
  ['success', 200, () => push()],
  ['signed out', 401, () => { h.auth.mockResolvedValue(null); return push() }],
  ['cut off by a reset', 401, () => { h.barrier.mockResolvedValue(h.CUT_OFF); return push() }],
  ['rate limited', 429, () => { h.rateLimit.mockReturnValue(false); return push() }],
  ['not JSON', 400, () => push('{')],
  ['wrong envelope', 400, () => push('{}')],
  ['too large', 413, () => push('x'.repeat(4 * 1024 * 1024 + 1))],
  ['the push itself throws', 500, () => { h.barrier.mockRejectedValue(new Error('boom')); return push() }],
  ['something before it throws', 500, () => { h.auth.mockRejectedValue(new Error('boom')); return push() }],
]

describe('POST /api/sync/push is never cached', () => {
  it.each(cases)('%s (%i)', async (_name, status, send) => {
    const res = await send()
    expect(res.status).toBe(status)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  // #4469 and #4982 meet on this branch: the wrapper must add its header without dropping the route's.
  it('a 429 carries Retry-After and private, no-store together', async () => {
    h.rateLimit.mockReturnValue(false)
    const res = await push()
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('35')
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })
})
