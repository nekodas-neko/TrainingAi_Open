// #4581: a set or finish the server refused for a lost read comes back marked retryable, and the route
// reports each person-day once however often the phone sends it again. Other retryable faults are untouched.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { LostReadError, STORED_WITHOUT_READ_WARNING } from '@trainingai/shared/errors'
import { resetWithheldWriteReports } from '@/lib/health/withheld-write-report'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4581', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/data/postgres/user-write-barrier', () => ({ CUT_OFF: Symbol('cut'), withUserWriteBarrier: async (_u: string, _s: unknown, fn: () => unknown) => fn() }))
vi.mock('@/lib/health/walking-plan-service', () => ({ settleWalkingPlanSoon: () => undefined }))
const answer = vi.hoisted(() => ({ errors: [] as object[], warnings: [] as object[] }))
vi.mock('@/lib/data', () => ({ getRepository: async () => ({ pushMutations: async () => ({ processed: 0, errors: answer.errors, warnings: answer.warnings }) }) }))

import { reportServerError } from '@/lib/observability'
import { POST } from '@/app/api/sync/push/route'

const push = () => POST(new NextRequest('http://localhost/api/sync/push', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ mutations: [{ id: 'm1', domain: 'workout_log', date: '2026-12-01', payload: {} }] }),
}))
const lost = () => vi.mocked(reportServerError).mock.calls.filter(c => String((c[1] as { url?: string })?.url).includes('lost-read'))

describe('push route report of a lost read (#4581)', () => {
  beforeEach(() => { resetWithheldWriteReports(); vi.mocked(reportServerError).mockClear(); answer.errors = []; answer.warnings = [] })

  it('reports a person-day once across repeated sends', async () => {
    answer.errors = [{ id: 'm1', domain: 'workout_log', date: '2026-12-01', error: new LostReadError('The session phase').message, retryable: true }]
    for (let i = 0; i < 4; i++) { const r = await push(); expect(r.status).toBe(200) }
    expect(lost()).toHaveLength(1)
  })

  it('does not treat another retryable fault as a lost read', async () => {
    answer.errors = [{ id: 'm1', domain: 'workout_log', date: '2026-12-01', error: 'Error: connection terminated', retryable: true }]
    await push()
    expect(lost()).toHaveLength(0)
  })

  it('a write stored without a read that keeps failing is reported once per person-day, and not as a discarded value', async () => {
    answer.warnings = [{ id: 'm1', domain: 'workout_log', date: '2026-12-01', warning: STORED_WITHOUT_READ_WARNING }]
    for (let i = 0; i < 4; i++) await push()
    const calls = vi.mocked(reportServerError).mock.calls
    expect(calls.filter(c => String((c[1] as { url?: string })?.url).includes('stored-without-read'))).toHaveLength(1)
    expect(calls.filter(c => String((c[0] as Error).message).includes('had a value discarded'))).toHaveLength(0)
  })
})
