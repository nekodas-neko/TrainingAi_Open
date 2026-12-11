/**
 * `/api/water-log` is the frozen web app's route: it adds a positive amount and nothing else. The
 * sync path now accepts a negative delta (an undo), and the day is capped at 20,000 ml in the one
 * statement that applies any delta, so this pins what the route itself still refuses.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const incrementWaterLog = vi.fn(async (_user: string, _date: string, _ml: number) => undefined)
vi.mock('@/auth', () => ({ auth: vi.fn(async () => ({ user: { id: 'user-1', timezone: 'Australia/Brisbane' } })) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/data', () => ({ getRepository: async () => ({ incrementWaterLog }) }))

import { POST } from '@/app/api/water-log/route'

const post = (ml: unknown) =>
  POST(new Request('http://localhost/api/water-log', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ml }),
  }) as never)

describe('POST /api/water-log stays add-only', () => {
  beforeEach(() => incrementWaterLog.mockClear())

  it.each([-250, -1, 0, -5000, 5001, '250', null])('refuses %j with 400 and writes nothing', async (ml) => {
    const res = await post(ml)
    expect(res.status).toBe(400)
    expect(incrementWaterLog).not.toHaveBeenCalled()
  })

  it('accepts 250 and adds exactly that', async () => {
    const res = await post(250)
    expect(res.status).toBe(200)
    expect(incrementWaterLog).toHaveBeenCalledTimes(1)
    expect(incrementWaterLog.mock.calls[0][2]).toBe(250)
  })
})
