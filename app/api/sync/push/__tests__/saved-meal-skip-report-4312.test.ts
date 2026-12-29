// #4312: a write for a deleted saved meal comes back as a warning the phone settles on. It is skipped on
// purpose, so the route files no error row for it, however often an unsynced phone sends it again.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { SAVED_MEAL_DELETED_WARNING } from '@trainingai/shared/errors'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4312', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/data/postgres/user-write-barrier', () => ({ CUT_OFF: Symbol('cut'), withUserWriteBarrier: async (_u: string, _s: unknown, fn: () => unknown) => fn() }))
vi.mock('@/lib/health/walking-plan-service', () => ({ settleWalkingPlanSoon: () => undefined }))
// #3925: the Body Battery settle runs behind this route on the real repository; its own tests cover it.
vi.mock('@/lib/health/body-battery-settle', () => ({ settleBodyBatteryDaysSoon: () => undefined }))
const answer = vi.hoisted(() => ({ warnings: [] as object[] }))
vi.mock('@/lib/data', () => ({ getRepository: async () => ({ pushMutations: async () => ({ processed: 1, errors: [], warnings: answer.warnings }) }) }))

import { reportServerError } from '@/lib/observability'
import { POST } from '@/app/api/sync/push/route'

const push = () => POST(new NextRequest('http://localhost/api/sync/push', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ mutations: [{ id: 'm1', domain: 'saved_meals', date: '2026-12-01', payload: {} }] }),
}))

describe('push route and a skipped saved-meal write (#4312)', () => {
  beforeEach(() => { vi.mocked(reportServerError).mockClear(); answer.warnings = [] })

  it('files no error row for a skip, and passes the warning to the phone', async () => {
    answer.warnings = [{ id: 'm1', domain: 'saved_meals', date: '2026-12-01', warning: SAVED_MEAL_DELETED_WARNING }]
    for (let i = 0; i < 3; i++) {
      const res = await push()
      expect(res.status).toBe(200)
      expect((await res.json()).warnings).toEqual(answer.warnings)
    }
    expect(vi.mocked(reportServerError)).not.toHaveBeenCalled()
  })

  it('still files a discarded value that is not a skip', async () => {
    answer.warnings = [{ id: 'm1', domain: 'saved_meals', date: '2026-12-01', warning: 'name trimmed to 120 characters' }]
    await push()
    expect(vi.mocked(reportServerError).mock.calls.filter(c => String((c[0] as Error).message).includes('had a value discarded'))).toHaveLength(1)
  })
})
