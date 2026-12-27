// The ask for last night (#5262): signed-in only, rate limited, and it takes no input.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const authMock = vi.fn<() => Promise<{ user: { id: string } } | null>>()
const rateLimit = vi.fn(() => true)
const requestOuraRefresh = vi.fn()
vi.mock('@/auth', () => ({ auth: () => authMock() }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: (...a: unknown[]) => rateLimit(...(a as [])) }))
vi.mock('@/lib/data', () => ({ getRepositoryAsync: async () => ({}) }))
vi.mock('@/lib/oura/cloud/refresh', () => ({ requestOuraRefresh: (...a: unknown[]) => requestOuraRefresh(...a) }))

import { POST } from '../refresh/route'

const post = () => POST()

describe('POST /api/oura/refresh', () => {
  beforeEach(() => {
    authMock.mockReset(); requestOuraRefresh.mockReset(); rateLimit.mockReset()
    rateLimit.mockReturnValue(true)
    authMock.mockResolvedValue({ user: { id: 'u1' } })
  })

  it('refuses a request with no session, and a rate-limited one', async () => {
    authMock.mockResolvedValueOnce(null)
    expect((await post()).status).toBe(401)
    rateLimit.mockReturnValueOnce(false)
    expect((await post()).status).toBe(429)
    expect(requestOuraRefresh).not.toHaveBeenCalled()
  })

  it('answers what happened for the signed-in user, never cached', async () => {
    requestOuraRefresh.mockResolvedValue('started')
    const res = await post()
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ status: 'started' })
    expect(requestOuraRefresh.mock.calls[0][1]).toBe('u1')
  })
})
