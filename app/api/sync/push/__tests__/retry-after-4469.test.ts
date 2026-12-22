// #4469: a 429 from the push route says when a slot frees, so the phone's queues wait for it
// instead of asking again every minute. The real limiter is used; only its database is stubbed.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/data/postgres/client', () => ({
  ensureSchema: vi.fn(async () => {}),
  getPool: () => ({ query: vi.fn(async () => { throw new Error('no database in this test') }) }),
}))
vi.mock('@/lib/data/postgres/user-write-barrier', () => ({
  CUT_OFF: Symbol('cut-off'),
  withUserWriteBarrier: async (_u: string, _s: unknown, run: () => Promise<unknown>) => run(),
}))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'retry-user', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => ({ pushMutations: async () => ({ processed: 0, errors: [] }) }),
}))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))

import { NextRequest } from 'next/server'
import { POST } from '../route'
import { _resetRateLimitL1, _awaitRateLimitFlushes } from '@/lib/rate-limit'

const push = () =>
  POST(new NextRequest('http://localhost/api/sync/push', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mutations: [] }),
  }))

beforeEach(() => { _resetRateLimitL1(); vi.useFakeTimers({ toFake: ['Date'] }) })
afterEach(async () => { vi.useRealTimers(); await _awaitRateLimitFlushes() })

describe('POST /api/sync/push 429', () => {
  it('carries Retry-After in whole seconds until the window frees', async () => {
    for (let i = 0; i < 60; i++) expect((await push()).status).toBe(200)
    vi.advanceTimersByTime(25_400)
    const res = await push()
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('35') // 34.6 s left, rounded up
  })

  it('never says less than one second, and never more than the window', async () => {
    for (let i = 0; i < 60; i++) await push()
    vi.advanceTimersByTime(59_900)
    expect((await push()).headers.get('Retry-After')).toBe('1')
  })

  it('says 1, not the whole window, at exactly the tick the limiter still refuses', async () => {
    for (let i = 0; i < 60; i++) await push()
    vi.advanceTimersByTime(60_000) // now === resetAt: the limiter still refuses here
    const res = await push()
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('1')
  })
})
