// #4114 item 1: the Coach's "About" line on an AI-planned program reads the session's stored state, as the
// session screen and the Next workout card do. A stored baseline, or a plan's own deload, is "a deload or
// a test" instead of "the plan is made when you start"; a normal phase says what it said before.
import { describe, it, expect, vi } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'
import { liftLine } from '@/lib/coach/about'

const TZ = 'Australia/Brisbane'
const today = todayInTz(TZ)
const style = { id: 'style-main', name: 'Main', sets: [{ pct: 80, reps: 8, restSec: 120, useFor1rm: true }] }
const session = {
  id: 'sess-1', programId: 'prog-1', name: 'Push', position: 0, timeBudgetMinutes: 60,
  exercises: [{ id: 'ex-p', sessionId: 'sess-1', exerciseName: 'Bench Press', styleId: 'style-main', position: 0, exerciseRole: 'primary', muscleGroups: [] }],
}
const target = {
  id: 'ex-p', sessionId: 'sess-1', exerciseName: 'Bench Press', exerciseId: null, styleId: 'style-main', position: 0, muscleGroups: [],
  exerciseRole: 'primary', sessionName: 'Push', programId: 'prog-1', accessoryPhaseStyled: false, phaseMode: 'ai_dynamic',
}
const stored = (phase: string, baselineComplete: boolean) => ({
  id: 'per-1', userId: 'user-1', programSessionId: 'sess-1', phase, phaseStartedAt: new Date(), sessionsInPhase: 0, baselineComplete,
  baseline1rm: {}, prescription: null, prescriptionGeneratedAt: null, prescriptionExpiresAt: null, prescriptionStatus: 'none',
  lastSessionRanPrescription: null, pendingTransition: null, preEmergencyDeloadPhase: null, updatedAt: new Date(),
})

function repoFor(periodization: ReturnType<typeof stored> | null) {
  const program = { id: 'prog-1', userId: 'user-1', phaseMode: 'ai_dynamic', trainingGoal: 'strength', sessions: [session] }
  return {
    getActiveProgram: vi.fn(async () => program),
    listProgressionStyles: vi.fn(async () => [style]),
    listExerciseLibrary: vi.fn(async () => [{ id: 'lib-1', name: 'Bench Press', exerciseType: 'weighted', equipment: ['barbell'], muscles: [] }]),
    getProgramPhaseState: vi.fn(async () => ({ phases: [], sessionCounts: new Map() })),
    getLastExerciseLogsBatch: vi.fn(async () => new Map()),
    getLastRealOneRmBatch: vi.fn(async (_u: string, names: string[]) => new Map(names.map(n => [n, { estimated1rm: 100, target80: 80 }]))),
    getExerciseEstimates: vi.fn(async () => []),
    listPersonalRecords: vi.fn(async () => new Map()),
    listExercisePreferences: vi.fn(async () => new Map()),
    getSessionPeriodization: vi.fn(async () => periodization),
    listSessionPeriodizationForProgram: vi.fn(async () => []),
    listProgramCompletions: vi.fn(async () => []),
    listUnfinishedLoggedSessions: vi.fn(async () => []),
  }
}
// `readExerciseContext` reads the database for the stored plan; with no plan stored it answers none, and this
// test has no database, so it is answered the way an empty one answers.
vi.mock('@/lib/coach/context', async () => ({
  ...(await vi.importActual<object>('@/lib/coach/context')),
  readExerciseContext: vi.fn(async () => ({ storedPlan: null })),
}))
const db = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }) }
const line = (p: ReturnType<typeof stored> | null) => liftLine(db as never, repoFor(p) as never, 'user-1', target as never, TZ, today)

describe('the Coach About line on an AI-planned program reads the stored phase (#4114)', () => {
  it('a stored baseline: a deload or a test, as the screen (the AMRAP set), not "made when you start"', async () => {
    expect(await line(stored('baseline', false))).toBe('Bench Press · next session is a deload or a test')
  })
  it("a plan's own deload with no plan driving the bar: a deload or a test", async () => {
    expect(await line(stored('deload', true))).toBe('Bench Press · next session is a deload or a test')
  })
  it('nothing changes: a normal phase, or nothing stored, still says the plan is made when you start', async () => {
    expect(await line(stored('accumulation', true))).toBe('Bench Press · next plan is made when you start')
    expect(await line(null)).toBe('Bench Press · next plan is made when you start')
  })
})
