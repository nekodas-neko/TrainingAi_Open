// #4478: the strap and scale upload routes say how long to wait when they refuse on the limit, so the
// phone's queues can wait that long. No database: the refusal is answered before any read.
import { describe, it, expect, vi } from 'vitest'
import { rateLimit } from '@/lib/rate-limit'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'retry-after-4478' } }) }))

describe.each([
  ['/api/hr-ingest', 'hr-ingest', 120, () => import('@/app/api/hr-ingest/route')],
  ['/api/scale-ble/samples', 'scale-ble-ingest', 30, () => import('@/app/api/scale-ble/samples/route')],
] as const)('%s past its limit', (path, key, limit, load) => {
  it('answers 429 with Retry-After in whole seconds, inside the window', async () => {
    for (let i = 0; i < limit; i++) rateLimit(`${key}:retry-after-4478`, limit, 60_000)
    const { POST } = await load()
    const res = await POST(new Request(`http://x${path}`, { method: 'POST', body: '{}' }))
    expect(res.status).toBe(429)
    const seconds = Number(res.headers.get('Retry-After'))
    expect(Number.isInteger(seconds) && seconds >= 1 && seconds <= 60).toBe(true)
  })
})
