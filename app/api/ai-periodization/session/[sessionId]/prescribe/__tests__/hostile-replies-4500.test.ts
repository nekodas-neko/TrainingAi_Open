// #4500 — a bad reply from Google itself, through the real SDK, retry and instrument wrapper, for the
// workout plan. The route calls `generatePrescriptionForSession`, which asks the model and, when that
// fails, answers with the program's own numbers and stores them with a short expiry (RV-202). So the
// table here is the "degrades" kind: 200, the log row `ok = false`, and what is stored is that fallback.
// Only the HTTP `fetch` is fake (lib/ai/__tests__/helpers/fake-gemini.ts).
import { expect, vi, beforeEach } from 'vitest'
import type { AiPrescription } from '@trainingai/shared/types/ai-periodization'
import { gemini, text } from '@/lib/ai/__tests__/helpers/fake-gemini'
import { runHostileTable } from '@/lib/ai/__tests__/helpers/hostile-table'
import { recordingRepository } from '@/lib/ai/__tests__/helpers/recording-repository'
import { SCENARIOS, SESSION_ID, fakeRepo } from '@trainingai/shared/ai-periodization/__tests__/fixtures/lift-preference-scenarios'

// A fresh user per test: a generation is deduplicated per (user, session) for a short while.
const mocks = vi.hoisted(() => ({ signals: null as unknown, user: 'u-4500', n: 0 }))
vi.mock('@ai-sdk/google', async () => (await import('@/lib/ai/__tests__/helpers/fake-gemini')).fakeGoogleModule())
vi.mock('@/lib/ai/retry', async importOriginal => (await import('@/lib/ai/__tests__/helpers/instant-backoff')).withInstantBackoff(await importOriginal()))
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: mocks.user, timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
const reportServerError = vi.fn()
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => reportServerError(...a) }))
// The signals are a fixture: reading a lifter's history is not what this file is about.
vi.mock('@trainingai/shared/ai-periodization/signals', async importOriginal => ({
  ...(await importOriginal<typeof import('@trainingai/shared/ai-periodization/signals')>()),
  aggregateSignals: async () => mocks.signals,
}))

const insertAiCallLog = vi.fn(async (_row: unknown) => {})
const stored: AiPrescription[] = []
const SESSION_UUID = '00000000-0000-4000-8000-000000004500'
const program = {
  id: 'prog-1', createdAt: new Date(0), trainingGoal: 'strength', phaseMode: 'ai_dynamic',
  sessions: [{ id: SESSION_UUID, timeBudgetMinutes: 90, exercises: [{ exerciseName: 'Lift p' }, { exerciseName: 'Lift a' }] }],
}
const base = () => fakeRepo('accumulation', [], {
  getActiveProgramWithStructureStamp: async () => ({ program, structure: 'stamp' }),
  getActiveProgram: async () => program,
  storePrescription: async (_u: string, _s: string, p: AiPrescription) => { stored.push(p); return true },
  storePrescriptionForCurrentPreferences: async (_u: string, _s: string, p: AiPrescription) => { stored.push(p); return { stored: true, prescription: p } },
  listExercisePreferences: async () => new Map(),
  listPersonalRecords: async () => new Map(),
  getLastRealOneRmBatch: async () => new Map(),
  getExerciseEstimates: async () => [],
  getLastExerciseLogsBatch: async () => new Map(),
})
// The fixture repo answers every unknown name with an async function, `then` included, so it must not be
// returned from an async function as it is (it would be awaited as a thenable and never settle).
const repo = () => {
  const b = base()
  return new Proxy({} as object, { get: (_t, p: string) => p === 'then' ? undefined : p === 'insertAiCallLog' ? (row: unknown) => insertAiCallLog(row) : (b as never as Record<string, unknown>)[p] })
}
// Every repository call the route makes is recorded. The reads are named; anything else is a write.
const recorded = recordingRepository(() => repo() as never, [
  'getActiveProgramWithStructureStamp', 'getCheckinSessionBudgetMin', 'listSessionPeriodizationForProgram', 'listProgramCompletions',
  'listProgramPhases', 'getSessionPeriodization', 'listExercisePreferences', 'getSessionReadLogs', 'getExerciseEquipment',
  'listCheckinHeldLifts', 'getLastExerciseLogsBatch', 'listPersonalRecords', 'getLastRealOneRmBatch', 'getExerciseEstimates',
  'getBudgetWorkoutsFrom',
])
vi.mock('@/lib/data', () => ({ getRepository: async () => recorded.repo }))

import { POST } from '@/app/api/ai-periodization/session/[sessionId]/prescribe/route'

beforeEach(() => {
  reportServerError.mockClear()
  mocks.user = `u-4500-${++mocks.n}`
  gemini.reset(); insertAiCallLog.mockClear(); stored.length = 0; recorded.reset()
  mocks.signals = structuredClone(SCENARIOS[3].signals)
})
void SESSION_ID

runHostileTable({
  section: 'prescription',
  kind: 'object',
  call: () => POST(
    new Request(`http://localhost/api/ai-periodization/session/${SESSION_UUID}/prescribe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }) as never,
    { params: Promise.resolve({ sessionId: SESSION_UUID }) },
  ) as Promise<Response>,
  saved: () => recorded.writes(),
  reports: () => reportServerError.mock.calls,
  logged: () => insertAiCallLog.mock.calls.map(([r]) => r as { section: string; ok: boolean }),
  good: {
    // The same model answer the lift-preference tests use (lifts p and a).
    script: [text(SCENARIOS[2].model)],
    // A model plan carries no `source`; only the program's own numbers are marked 'rules'.
    check: (_res, b) => { expect((b as { prescription: { source?: string; exercises: unknown[] } }).prescription.source).toBeUndefined(); expect((b as { prescription: { exercises: unknown[] } }).prescription.exercises.length).toBeGreaterThan(0) },
  },
  degrades: {
    check: b => expect(b).toMatchObject({ prescription: { source: 'rules' } }),
    savedCheck: () => {
      // The program's own numbers, stored once, with an expiry that lets the model be tried again today.
      expect(stored).toHaveLength(1)
      expect(stored[0].source).toBe('rules')
      // The writes are the route's own session set-up, which happens before the model is asked and
      // is the same for any reply, and the one prescription store. Nothing else.
      expect(recorded.writes()).toEqual([
        'ensureSessionPeriodization', 'reconcileSessionsInPhase', 'setProgramPendingTransition', 'storePrescriptionForCurrentPreferences',
      ])
    },
  },
})
