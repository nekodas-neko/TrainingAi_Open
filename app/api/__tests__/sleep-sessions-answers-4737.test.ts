// #4737: every answer /api/sleep-sessions gives is `private, no-store` (the 401, 429, 400 and a
// repository fault included), a fault answers a JSON 500 rather than Next's bare one, and the route is
// rate limited per user. Made-up account.
import { beforeEach, describe, expect, it, vi } from 'vitest'

let user: { id: string; timezone?: string } | null = null
let limited = false
let fault: unknown = null
const limiterKeys: string[] = []
const reportServerError = vi.fn()

vi.mock('@/auth', () => ({ auth: async () => (user ? { user } : null) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: (key: string) => { limiterKeys.push(key); return !limited } }))
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))
vi.mock('@/lib/data', () => {
  const repo = {
    listSleepSessions: async () => { if (fault) throw fault; return [] },
    getOuraDaily: async () => [],
    getSleepCoverageEnd: async () => null,
    listBodyMetrics: async () => [],
  }
  return { getRepository: async () => repo, getRepositoryAsync: async () => repo }
})

import { GET } from '@/app/api/sleep-sessions/route'

const get = (qs = '') => GET(new Request(`http://localhost/api/sleep-sessions${qs}`))

describe('/api/sleep-sessions answers (#4737)', () => {
  beforeEach(() => { user = { id: 'u-4737' }; limited = false; fault = null; limiterKeys.length = 0; reportServerError.mockClear() })

  it('401 carries no-store', async () => {
    user = null
    const res = await get()
    expect(res.status).toBe(401)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('429 carries no-store and the limiter is keyed to the user', async () => {
    limited = true
    const res = await get()
    expect(res.status).toBe(429)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(limiterKeys).toEqual(['u-4737:sleep-sessions'])
  })

  it('400 for a bad days value carries no-store', async () => {
    const res = await get('?days=99')
    expect(res.status).toBe(400)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('a repository fault answers a JSON 500 with no-store and is reported', async () => {
    fault = new Error('connection reset')
    const res = await get()
    expect(res.status).toBe(500)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ error: 'Something went wrong' })
    expect(reportServerError).toHaveBeenCalledTimes(1)
  })

  it('a good request answers 200 with no-store', async () => {
    const res = await get('?days=56')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })
})
