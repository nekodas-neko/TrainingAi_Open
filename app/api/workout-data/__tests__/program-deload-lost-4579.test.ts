// #4579 — the program deload check falls back to the type's own count when its read is lost. The fallback is
// unchanged (that would be a plan change); what changes is that the answer now names the read (`program deload`) so
// the phone holds its good copy, as it does for `starting estimates`. Made-up account and numbers; every read is a stub,
// and no model is reachable: `ai` is replaced so any call would throw. The golden (`program-deload-lost-4579.expected.json`)
// is what `main` served for the healthy read and for the same lost read: the figures must match it exactly.
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { expectPhoneReadsMarked } from '@/lib/__tests__/helpers/phone-schemas'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'

// The golden was recorded on this day and holds it (`dataDate`), and the made-up plan below is dated around
// it, so the clock is held there: read by the real clock, the test failed from the next local day on.
holdClockAtMiddayOf('2026-12-11', 'Australia/Brisbane')

const GOLDEN = new URL('./program-deload-lost-4579.expected.json', import.meta.url).pathname
const capturing = !!process.env.CAPTURE_4579_GOLDEN
const captured: Record<string, unknown> = {}

let failing = new Set<string>()
const reported = vi.hoisted(() => ({ calls: [] as unknown[][] }))
const exercise = { id: 'ex-1', sessionId: 'sess-1', position: 0, exerciseName: 'Made Up Press', styleId: 'style-1', exerciseRole: 'primary', muscleGroups: [] }
const sess = { id: 'sess-1', programId: 'prog-1', name: 'Push', position: 0, timeBudgetMinutes: 60, exercises: [exercise] }
const prog = { id: 'prog-1', phaseMode: 'ai_dynamic', trainingGoal: 'strength', schedule: null, sessions: [sess] }
const styles = [{ id: 'style-1', name: 'Standard', sets: [{ pct: 80, reps: 8, restSec: 90, useFor1rm: true }] }]
const state = {
  id: 'st-1', userId: 'u', programSessionId: 'sess-1', phase: 'deload', phaseStartedAt: new Date('2026-12-01T00:00:00Z'), sessionsInPhase: 1,
  baselineComplete: true, baseline1rm: {}, prescriptionGeneratedAt: new Date('2026-12-09T00:00:00Z'), prescriptionExpiresAt: new Date('2027-01-09T00:00:00Z'),
  prescriptionStatus: 'accepted', lastSessionRanPrescription: null, pendingTransition: null, preEmergencyDeloadPhase: null, updatedAt: new Date('2026-12-09T00:00:00Z'),
  prescription: {
    phase: 'deload', phaseAction: 'stay', deload: true, reasoning: 'Easy week.', estimatedSessionDurationMin: 40, weeklyVolumeContribution: {}, confidence: 0.7,
    confidenceReasons: [], droppedExerciseIds: [], programWeeksDoneAtPlan: 1, sessionsInPhaseAtPlan: 1,
    exercises: [{ sessionExerciseId: 'ex-1', name: 'Made Up Press', sets: 2, reps: 5, pct: 55, restSec: 120, deloaded: true }],
  },
}
const answers: Record<string, () => unknown> = {
  getNextSession: () => ({ isRestDay: false, session: sess, reason: '', program: prog }),
  getActiveProgram: () => prog,
  getSessionPeriodization: () => state,
  listProgressionStyles: () => styles,
  listExerciseLibrary: () => [{ name: 'Made Up Press', equipment: ['Barbell'], muscles: [] }],
  getProgramPhaseState: () => ({ phases: [], sessionCounts: new Map() }),
  getLastExerciseLogsBatch: () => new Map(),
  getLastRealOneRmBatch: () => new Map(),
  listPersonalRecords: () => new Map(),
  getExerciseEstimates: () => [{ exerciseName: 'Made Up Press', estimated1rm: 100 }],
  getDayExerciseNames: () => [],
  listExercisePreferences: () => new Map(),
  listSessionPeriodizationForProgram: () => [],
  listProgramCompletions: () => [],
  listProgramPhases: () => [],
  getMoodLog: () => null,
  getDayCheckin: () => null,
  getExerciseMuscleAssignments: () => ({}),
  getLastCompletedWorkoutBySession: () => new Map(),
}
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: '00000000-0000-4000-8000-000000004579', timezone: 'Australia/Brisbane' } }) }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => true }))
vi.mock('@/lib/observability', () => ({ reportServerError: (...a: unknown[]) => { reported.calls.push(a) } }))
vi.mock('@/lib/data', () => ({
  getRepository: async () => new Proxy({}, {
    get: (_t, method: string) => method === 'then' ? undefined : async () => {
      if (failing.has(method)) throw new Error('connection terminated unexpectedly')
      return method in answers ? answers[method]() : []
    },
  }),
}))
vi.mock('ai', async importOriginal => ({
  ...await importOriginal<typeof import('ai')>(),
  generateText: () => { throw new Error('no model call in a test') },
  generateObject: () => { throw new Error('no model call in a test') },
}))

beforeEach(() => { failing = new Set(); reported.calls = [] })
afterAll(() => { if (process.env.CAPTURE_4579_GOLDEN) writeFileSync(process.env.CAPTURE_4579_GOLDEN, JSON.stringify(captured, null, 2) + '\n') })

const golden = () => {
  const g = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Record<string, unknown>
  expect(Object.keys(g).length, 'the golden is empty: re-capture it on main').toBeGreaterThanOrEqual(6)
  return g
}
const card = async () => (await (await import('@/app/api/next-session/prescription/route')).GET()).json() as Promise<Record<string, unknown>>
const screenAll = async () => (await (await import('../route')).GET(new NextRequest('http://localhost/api/workout-data?tab=all'))).json() as Promise<Record<string, unknown>>
const screenOne = async () => (await (await import('../route')).GET(new NextRequest('http://localhost/api/workout-data?session=sess-1&poll=1'))).json() as Promise<Record<string, unknown>>
const read: Record<string, () => Promise<Record<string, unknown>>> = { card, screenAll, screenOne }
const withoutMark = ({ degraded: _d, ...rest }: Record<string, unknown>) => rest

describe('a lost program deload read is named, the fallback unchanged (#4579)', () => {
  for (const key of ['card', 'screenAll', 'screenOne'] as const) {
    it(`${key}: healthy has no degraded key and is main's answer; lost serves main's figures and names "program deload"`, async () => {
      const healthy = await read[key]()
      expect('degraded' in healthy).toBe(false)
      captured[`${key}Healthy`] = healthy
      failing = new Set(['listSessionPeriodizationForProgram'])
      const lost = await read[key]()
      captured[`${key}Lost`] = withoutMark(lost)
      if (capturing) return
      const g = golden()
      expect(healthy).toEqual(g[`${key}Healthy`])
      expect(withoutMark(lost)).toEqual(g[`${key}Lost`])
      expect(lost.degraded).toEqual(['program deload'])
    })
  }

  it('the program check is skipped for a type with no plan to check: nothing is lost, nothing is named', async () => {
    failing = new Set(['listSessionPeriodizationForProgram'])
    const saved = answers.getSessionPeriodization
    answers.getSessionPeriodization = () => ({ ...state, prescription: null })
    try {
      expect('degraded' in await screenOne()).toBe(false)
    } finally { answers.getSessionPeriodization = saved }
  })

  it('the phone reads the marked answers as the unmarked ones', async () => {
    if (capturing) return
    const healthyCard = await card(); const healthyOne = await screenOne()
    failing = new Set(['listSessionPeriodizationForProgram'])
    expect(await expectPhoneReadsMarked('next-prescription', healthyCard, await card())).toBe(true)
    expect(await expectPhoneReadsMarked('workout-session', healthyOne, await screenOne())).toBe(true)
  })

  it('a lost read leaves one report per person and day, with the read name', async () => {
    if (capturing) return
    failing = new Set(['listSessionPeriodizationForProgram'])
    const { resetLostReadReports } = await import('@/lib/lost-read-report')
    resetLostReadReports()
    await screenOne(); await screenOne(); await card()
    const urls = reported.calls.map(c => (c[1] as { url: string }).url)
    expect(urls.filter(u => u.endsWith(':lost-read'))).toHaveLength(1)
    expect(String((reported.calls[0][0] as Error).message)).toContain('read lost: program deload')
  })
})
