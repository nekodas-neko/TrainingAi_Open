// #4408 review: when saves land back to back the History read cannot get a consistent copy. The thread
// exists, so the answer is one the phone retries (503), never "not found" (404).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ busy: true }))
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: '00000000-0000-4000-8000-000000440841' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data/postgres/client', () => ({ getDb: () => ({}), ensureSchema: async () => {} }))
vi.mock('@/lib/coach/threads', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/coach/threads')>()
  return {
    ...real,
    loadThreadState: async () => {
      if (state.busy) throw new real.ThreadBusyError()
      return null
    },
  }
})

const get = async (id: string) => {
  const { GET } = await import('@/app/api/coach/threads/route')
  return GET(new Request(`http://localhost/api/coach/threads?threadId=${id}`))
}

describe('/api/coach/threads read while saves land (#4408)', () => {
  beforeEach(() => { state.busy = true })
  const id = '00000000-0000-4000-8000-000000440842'

  it('answers 503 with a retry hint, not 404, when no consistent copy could be read', async () => {
    const res = await get(id)
    expect(res.status).toBe(503)
    expect(res.headers.get('retry-after')).toBe('1')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })

  it('still answers 404 for a thread that is not there', async () => {
    state.busy = false
    expect((await get(id)).status).toBe(404)
  })
})
