// #4581: the two web routes answer a write refused for a lost read with a 503 the client retries, marked
// `private, no-store`, and report it once per person and day. Any other failure keeps its old answer.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { LostReadError } from '@trainingai/shared/errors'
import { resetWithheldWriteReports } from '@/lib/health/withheld-write-report'

vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'u-4581', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: vi.fn() }))
vi.mock('@/lib/observability/log-error', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
const thrown = vi.hoisted(() => ({ err: null as unknown }))
vi.mock('@trainingai/shared/workout/log-exercise', async importOriginal => ({
  ...(await importOriginal<object>()),
  logExerciseFromPayload: async () => { throw thrown.err },
}))
vi.mock('@trainingai/shared/workout/complete-workout', async importOriginal => ({
  ...(await importOriginal<object>()),
  completeWorkoutFromPayload: async () => { throw thrown.err },
}))
vi.mock('@/lib/workout/post-completion-hr', () => ({ syncAndAttributeSessionHr: async () => undefined }))

import { reportServerError } from '@/lib/observability'
import { POST as LOG } from '@/app/api/log-exercise/route'
import { POST as COMPLETE } from '@/app/api/complete-workout/route'

const req = (body: object) => new NextRequest('http://localhost/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const logBody = { sessionName: 'Upper', exercise: 'Bench', weights: [60], sets: 1, reps: [5] }
const completeBody = { workoutSessionId: '00000000-0000-4000-8000-000000004581' }
const lostReports = () => vi.mocked(reportServerError).mock.calls.filter(c => String((c[1] as { url?: string })?.url).includes('lost-read'))

describe('routes answer a lost read with a retryable 503 (#4581)', () => {
  beforeEach(() => { resetWithheldWriteReports(); vi.mocked(reportServerError).mockClear(); thrown.err = new LostReadError('The session phase') })

  it.each([['/api/log-exercise', LOG, logBody], ['/api/complete-workout', COMPLETE, completeBody]] as const)('%s', async (_n, route, body) => {
    for (let i = 0; i < 3; i++) {
      const res = await route(req(body))
      expect(res.status).toBe(503)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(JSON.stringify(await res.json())).not.toMatch(/phase/i) // no read or value in the answer
    }
    expect(lostReports()).toHaveLength(1)
  })

  it('any other failure answers as before', async () => {
    thrown.err = new Error('boom')
    expect((await LOG(req(logBody))).status).toBe(500)
    expect((await COMPLETE(req(completeBody))).status).toBe(404)
    expect(lostReports()).toHaveLength(0)
  })
})
