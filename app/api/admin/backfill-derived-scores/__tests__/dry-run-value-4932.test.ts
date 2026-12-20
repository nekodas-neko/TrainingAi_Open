import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// #4932: an unknown `dryRun` value is a 400, as on the sibling backfill routes, and nothing is read
// or written first. Mocks only; the admin gate and limiter are stubbed.
const h = vi.hoisted(() => ({ getRepository: vi.fn(async () => { throw new Error('repository reached') }) }))
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'u-admin', isAdmin: true, timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/admin', () => ({ requireAdmin: vi.fn(async () => {}), adminErrorResponse: () => new Response('{}', { status: 403 }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => ({ getRepository: h.getRepository }))

const call = async (qs: string) => {
  const { POST } = await import('../route')
  return POST(new NextRequest(`http://localhost/api/admin/backfill-derived-scores${qs}`, { method: 'POST' }))
}

beforeEach(() => { h.getRepository.mockClear() })

describe('backfill-derived-scores dryRun', () => {
  it.each(['yes', 'False', '1', '', 'TRUE'])('answers 400 for dryRun=%j and reads nothing', async (v) => {
    const res = await call(`?dryRun=${encodeURIComponent(v)}`)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/dryRun/)
    expect(h.getRepository).not.toHaveBeenCalled()
  })

  it.each(['true', 'false'])('lets dryRun=%s past the check', async (v) => {
    // A valid value is let through to the repository read, which this test makes throw.
    await expect(call(`?dryRun=${v}`)).rejects.toThrow('repository reached')
  })
})
