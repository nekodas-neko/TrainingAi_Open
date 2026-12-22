// #4548 — the admin day review is a display caller of the day audit: when a read inside an audit is lost it
// keeps answering, each day marked, instead of a 500. The audit itself is stubbed to behave as the real one
// does: it throws when its caller did not say it can answer marked, and names the loss when it did.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const authMock = vi.fn(async () => ({ user: { id: 'admin-1', isAdmin: true, timezone: 'Australia/Brisbane' } }) as unknown)
vi.mock('@/auth', () => ({ auth: () => authMock() }))
vi.mock('@/lib/data', () => ({
  getRepository: vi.fn(async () => ({ getUserById: async () => ({ id: 'admin-1', isActive: true, isAdmin: true, timezone: 'Australia/Brisbane' }) })),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: vi.fn(() => true) }))
vi.mock('@/lib/admin', async importActual => ({ ...(await importActual<typeof import('@/lib/admin')>()), requireAdmin: async () => undefined }))

const buildDayAudit = vi.fn(async ({ date, onDegraded }: { date: string; onDegraded?: (n: string) => void }) => {
  if (!onDegraded) throw new Error(`[day-audit] goals could not be read for ${date}`)
  onDegraded('goals')
  return {
    date, timezone: 'Australia/Brisbane', generatedAt: '2026-11-18T00:00:00.000Z', historyWindowDays: 28,
    pillars: [{ pillar: 'sleep', label: 'Sleep', score: 82, model: { weights: { totalSleep: 28 } } }],
    context: {}, warnings: [], degraded: ['goals'],
  }
})
vi.mock('@trainingai/shared/health/score-audit/build-day-audit', () => ({ buildDayAudit: (o: never) => buildDayAudit(o) }))

import { GET } from '@/app/api/admin/day-review/route'
import { NextRequest } from 'next/server'

const get = (url: string) => GET(new NextRequest(new Request(`http://x${url}`)))

describe('GET /api/admin/day-review with a lost read (#4548)', () => {
  beforeEach(() => { buildDayAudit.mockClear() })

  it('a single day answers marked, not a 500', async () => {
    const res = await get('/api/admin/day-review?date=2026-11-17')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ date: '2026-11-17', degraded: ['goals'] })
  })

  it('a range answers every day marked, not a 500', async () => {
    const res = await get('/api/admin/day-review?from=2026-11-16&to=2026-11-18')
    expect(res.status).toBe(200)
    const body = await res.json() as { days: { date: string; degraded?: string[] }[] }
    expect(body.days.map(d => d.date)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18'])
    expect(body.days.every(d => d.degraded?.[0] === 'goals')).toBe(true)
    expect(buildDayAudit).toHaveBeenCalledTimes(3)
  })
})
