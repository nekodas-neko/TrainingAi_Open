// #4579 — the warm route's program deload read falls back to the type's own count when lost. That is unchanged and the
// route answers a status, not figures, so there is nothing to mark: the answer is the healthy one and the loss is reported
// once. Made-up account; every read is a stub; generation is replaced so no model is reachable.
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

// The stored plan below is made on 9 December and expires a month later: the test runs inside that month.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T02:00:00Z') })

const SESSION = '00000000-0000-4000-8000-000000004579'
const reported = vi.hoisted(() => ({ calls: [] as unknown[][] }))
let failing = false
const exercise = { id: 'ex-1', sessionId: SESSION, position: 0, exerciseName: 'Made Up Press', styleId: 'style-1', exerciseRole: 'primary', muscleGroups: [] }
const prog = { id: 'prog-1', phaseMode: 'ai_dynamic', trainingGoal: 'strength', schedule: null, sessions: [{ id: SESSION, programId: 'prog-1', name: 'Push', position: 0, timeBudgetMinutes: 60, exercises: [exercise] }] }
const state = {
  programSessionId: SESSION, phase: 'deload', phaseStartedAt: new Date('2026-12-01T00:00:00Z'), sessionsInPhase: 1, baselineComplete: true,
  prescriptionGeneratedAt: new Date('2026-12-09T00:00:00Z'), prescriptionExpiresAt: new Date('2027-01-09T00:00:00Z'), prescriptionStatus: 'accepted',
  pendingTransition: null, prescription: { phase: 'deload', deload: true, exercises: [], programWeeksDoneAtPlan: 1 },
}
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000004578', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => { reported.calls.push(a) } }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => new Proxy({}, {
    get: (_t, method: string) => method === 'then' ? undefined : async () => {
      if (method === 'getActiveProgram') return prog
      if (method === 'getSessionPeriodization') return state
      if (method === 'listSessionPeriodizationForProgram' && failing) throw new Error('connection terminated unexpectedly')
      return []
    },
  }),
}))
vi.mock('@trainingai/shared/ai-periodization/generate-prescription', () => ({ generatePrescriptionForSession: () => { throw new Error('no model call in a test') } }))
vi.mock('@trainingai/shared/ai-periodization/regenerate-in-background', () => ({ regeneratePrescriptionInBackground: () => { throw new Error('no regeneration in a test') } }))

import { resetLostReadReports } from '@/lib/lost-read-report'
const warm = async () => {
  const { POST } = await import('../route')
  const res = await POST(new Request('http://localhost/x', { method: 'POST' }), { params: Promise.resolve({ sessionId: SESSION }) })
  return { status: res.status, body: await res.json() }
}

describe('the warm route names a lost program deload read in the error log (#4579)', () => {
  afterAll(() => { vi.useRealTimers() })
  beforeEach(() => { failing = false; reported.calls = []; resetLostReadReports() })
  it('healthy reports nothing; lost answers the same and reports once', async () => {
    const healthy = await warm()
    expect(reported.calls).toHaveLength(0)
    failing = true
    const lost = await warm()
    await warm()
    expect(lost).toEqual(healthy)
    expect(reported.calls).toHaveLength(1)
    expect((reported.calls[0][0] as Error).message).toBe('read lost: program deload (Error: connection terminated unexpectedly)')
    expect(reported.calls[0][1]).toEqual({ userId: '00000000-0000-4000-8000-000000004578', url: 'ai-periodization-warm:lost-read' })
  })
})
