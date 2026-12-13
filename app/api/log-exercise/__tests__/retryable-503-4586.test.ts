// #4586: a retryable failure thrown after the set was stored answers 503, writes no error report.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4586', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
const thrown = vi.hoisted(() => ({ err: null as unknown }))
vi.mock('@trainingai/shared/workout/log-exercise', async importOriginal => ({
  ...(await importOriginal<object>()),
  logExerciseFromPayload: async () => { throw thrown.err },
}))

import { reportServerError } from '@/lib/observability'
import { POST } from '@/app/api/log-exercise/route'

const req = () => new NextRequest('http://localhost/x', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ sessionName: 'Upper', exercise: 'Bench', weights: [60], sets: 1, reps: [5] }),
})

describe('/api/log-exercise answers a retryable failure with 503 (#4586)', () => {
  beforeEach(() => { vi.mocked(reportServerError).mockClear() })

  it('a dropped connection: 503, no-store, no error report', async () => {
    thrown.err = Object.assign(new Error('Failed query'), { cause: Object.assign(new Error('gone'), { code: '57P01' }) })
    const res = await POST(req())
    expect(res.status).toBe(503)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(reportServerError).not.toHaveBeenCalled()
  })

  it('any other failure still answers 500 and is reported', async () => {
    thrown.err = new Error('boom')
    expect((await POST(req())).status).toBe(500)
    expect(reportServerError).toHaveBeenCalledTimes(1)
  })
})
