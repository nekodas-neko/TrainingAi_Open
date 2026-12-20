import { describe, it, expect, vi, beforeEach } from 'vitest'

const authMock = vi.fn()
const rateMock = vi.fn()
vi.mock('@/auth', () => ({ auth: () => authMock() }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: (...a: unknown[]) => rateMock(...a) }))
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => ({}) }))
vi.mock('@/lib/data/postgres/client', () => ({ ensureSchema: async () => {}, getDb: () => ({}) }))

import { z } from 'zod'
import { withCheckinRoute } from '../route'

const NO_STORE = 'private, no-store'
const post = (body: string) => new Request('http://x/api', { method: 'POST', body, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  authMock.mockReset()
  rateMock.mockReset()
  rateMock.mockReturnValue(true)
})

describe('withCheckinRoute answers', () => {
  it('401 carries no-store', async () => {
    authMock.mockResolvedValue(null)
    const res = await withCheckinRoute(post('{}'), 'state', null, async () => ({}))
    expect(res.status).toBe(401)
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
  })
  it('429 carries no-store', async () => {
    authMock.mockResolvedValue({ user: { id: 'u1' } })
    rateMock.mockReturnValue(false)
    const res = await withCheckinRoute(post('{}'), 'state', null, async () => ({}))
    expect(res.status).toBe(429)
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
  })
  it('400 on a bad body carries no-store', async () => {
    authMock.mockResolvedValue({ user: { id: 'u1' } })
    const res = await withCheckinRoute(post('not json'), 'save', z.object({ a: z.string() }).strict(), async () => ({}))
    expect(res.status).toBe(400)
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
  })
  it('500 carries no-store', async () => {
    authMock.mockResolvedValue({ user: { id: 'u1' } })
    const res = await withCheckinRoute(post('{}'), 'state', null, async () => { throw new Error('boom') })
    expect(res.status).toBe(500)
    expect(res.headers.get('Cache-Control')).toBe(NO_STORE)
  })
})
