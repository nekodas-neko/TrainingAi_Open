// #4579 — the Coach's lift-preference write checks the program's deload; a lost read falls back to the type's own
// count. That fallback is unchanged and the Coach has no answer to mark, so the loss is reported once (the read's name,
// the person's local day) and the answer is exactly the healthy one. Fake repository; 0 model requests; made-up names.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'

const reported = vi.hoisted(() => ({ calls: [] as unknown[][] }))
vi.mock('@/lib/observability', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/observability')>()),
  reportServerError: (...a: unknown[]) => { reported.calls.push(a) },
}))
vi.mock('@/lib/coach/context', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/coach/context')>()),
  readExerciseContext: async () => null,
}))

import { baseRepsFor, type Context } from '@/lib/coach/domains/lift-preference'
import { resetLostReadReports } from '@/lib/lost-read-report'

const TZ = 'Australia/Brisbane'
const style = { id: 'style-main', name: 'Main', sets: [{ pct: 80, reps: 8, restSec: 120, useFor1rm: true }, { pct: 80, reps: 8, restSec: 120, useFor1rm: true }] }
const session = {
  id: 'sess-1', programId: 'prog-1', name: 'Push', position: 0, timeBudgetMinutes: 60,
  exercises: [{ id: 'ex-p', sessionId: 'sess-1', exerciseName: 'Bench Press', styleId: 'style-main', position: 0, exerciseRole: 'primary', muscleGroups: [] }],
}
const target = {
  id: 'ex-p', sessionId: 'sess-1', exerciseName: 'Bench Press', exerciseId: null, styleId: 'style-main', position: 0, muscleGroups: [],
  exerciseRole: 'primary', sessionName: 'Push', programId: 'prog-1', accessoryPhaseStyled: false,
}
const none = { repMin: null, repMax: null, restSec: null, nextLoadStep: null, setsDelta: null, oneShotSetAt: null, deletedAt: null }
const moreReps = [{ id: 'c1', field: 'repRange' as const, from: null, to: 'more_reps' }]
const ctx = { target, plans: [] } as unknown as Context

function repo(failProgramRead: boolean) {
  const program = { id: 'prog-1', userId: 'user-1', phaseMode: 'ai_dynamic', trainingGoal: 'strength', sessions: [session] }
  const state = {
    programSessionId: 'sess-1', phase: 'deload', prescriptionStatus: 'consumed', sessionsInPhase: 0, baselineComplete: true,
    phaseStartedAt: new Date('2026-12-08T02:00:00Z'), pendingTransition: null,
    prescription: { phase: 'deload', phaseAction: 'deload_recommended', deload: true, exercises: [], reasoning: '', confidence: 1 },
  }
  return {
    getActiveProgram: vi.fn(async () => program),
    listProgressionStyles: vi.fn(async () => [style]),
    listExerciseLibrary: vi.fn(async () => [{ id: 'lib-1', name: 'Bench Press', exerciseType: 'weighted', equipment: ['barbell'], muscles: [] }]),
    getProgramPhaseState: vi.fn(async () => ({ phases: [], sessionCounts: new Map() })),
    getLastExerciseLogsBatch: vi.fn(async () => new Map()),
    getLastRealOneRmBatch: vi.fn(async () => new Map()),
    getExerciseEstimates: vi.fn(async () => []),
    listPersonalRecords: vi.fn(async () => new Map()),
    listExercisePreferences: vi.fn(async () => new Map()),
    getSessionPeriodization: vi.fn(async () => state),
    listSessionPeriodizationForProgram: vi.fn(async () => { if (failProgramRead) throw new Error('connection terminated unexpectedly'); return [state] }),
    listProgramCompletions: vi.fn(async () => []),
    listUnfinishedLoggedSessions: vi.fn(async () => []),
  }
}

describe("the Coach's program deload read (#4579)", () => {
  beforeEach(() => { reported.calls = []; resetLostReadReports() })

  it('healthy: nothing is reported', async () => {
    await baseRepsFor(ctx, none, moreReps, async () => repo(false) as never, 'user-1', todayInTz(TZ), TZ)
    expect(reported.calls).toHaveLength(0)
  })

  it('lost: the answer is the healthy one (the fallback is unchanged) and the loss is reported once, however often it recurs', async () => {
    const healthy = await baseRepsFor(ctx, none, moreReps, async () => repo(false) as never, 'user-1', todayInTz(TZ), TZ)
    reported.calls = []
    const lost = await baseRepsFor(ctx, none, moreReps, async () => repo(true) as never, 'user-1', todayInTz(TZ), TZ)
    await baseRepsFor(ctx, none, moreReps, async () => repo(true) as never, 'user-1', todayInTz(TZ), TZ)
    expect(lost).toEqual(healthy)
    expect(reported.calls).toHaveLength(1)
    expect((reported.calls[0][0] as Error).message).toBe('read lost: program deload (Error: connection terminated unexpectedly)')
    expect(reported.calls[0][1]).toEqual({ userId: 'user-1', url: 'coach-lift-preference:lost-read' })
  })
})
