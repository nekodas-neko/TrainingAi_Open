// #4179 item 1: the Coach's lift-preference write works a relative rep request ("two more reps") out from
// the program's static reader, which checks the program's deload against the person's local week. It used to
// be handed no timezone and so used Brisbane's. Item 2 (no code): since #4178 that reader also sees an
// AI-planned program's stored baseline or deload, so a relative request there is refused in plain words, and
// an AI-planned program with no driving plan in a confirmed early-deload week reads "deload or a test".
// Fake repository; 0 model requests; made-up names.
import { describe, it, expect, vi } from 'vitest'
import { dateStrMidnightInTz, todayInTz } from '@trainingai/shared/date-utils'
import { trainingWeekStartOf } from '@trainingai/shared/ai-periodization/program-phase'
import { baseRepsFor, workOutChange, type Context } from '@/lib/coach/domains/lift-preference'
import { liftLine } from '@/lib/coach/about'

// No stored plan drives the lift: the stored-plan reader answers none (the AI-planned program has not
// generated one yet), and the library read finds no row.
vi.mock('@/lib/coach/context', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/coach/context')>()),
  readExerciseContext: async () => null,
}))
const emptyDb = { select: () => { const q: Record<string, unknown> = {}; for (const k of ['from', 'where', 'limit']) q[k] = () => q; q.then = (res: (v: unknown[]) => unknown) => res([]); return q } } as never

const BRISBANE = 'Australia/Brisbane'
const LA = 'America/Los_Angeles'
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

/** A Wednesday at local midday in `tz` (never near midnight, where two zones' weeks can differ). */
const midday = (tz: string) => new Date(dateStrMidnightInTz('2026-11-18', tz).getTime() + 12 * 3_600_000)

function repo(phaseMode: string, opts: { phase?: string; phaseStartedAt?: Date; earlyDeloadWeekStart?: string; plan?: object } = {}) {
  const program = { id: 'prog-1', userId: 'user-1', phaseMode, trainingGoal: 'strength', sessions: [session], ...(opts.earlyDeloadWeekStart ? { earlyDeloadWeekStart: opts.earlyDeloadWeekStart } : {}) }
  const state = opts.phase
    ? { programSessionId: 'sess-1', phase: opts.phase, prescription: opts.plan ?? null, prescriptionStatus: 'consumed', sessionsInPhase: 0, baselineComplete: true, phaseStartedAt: opts.phaseStartedAt ?? new Date(), pendingTransition: null }
    : null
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
    getSessionPeriodization: vi.fn(async () => state),
    listSessionPeriodizationForProgram: vi.fn(async () => (state ? [state] : [])),
    listProgramCompletions: vi.fn(async (..._a: unknown[]) => []),
    listUnfinishedLoggedSessions: vi.fn(async () => []),
  }
}
const ctx = { target, plans: [] } as unknown as Context

describe('baseRepsFor hands the static reader the profile timezone (#4179)', () => {
  it('the deload check reads the person\'s local training week, not Brisbane\'s', async () => {
    const startedAt = midday(LA)
    // A deload with a stored plan: the program read has something to decide (a plan-less type is not read, #4257).
    const r = repo('ai_dynamic', { phase: 'deload', phaseStartedAt: startedAt, plan: { phase: 'deload', phaseAction: 'deload_recommended', deload: true, exercises: [], reasoning: '', confidence: 1 } })
    await baseRepsFor(ctx, none, moreReps, async () => r as never, 'user-1', todayInTz(LA), LA)
    expect(r.listProgramCompletions).toHaveBeenCalledTimes(1)
    const since = r.listProgramCompletions.mock.calls[0][2] as Date
    expect(since.getTime()).toBe(trainingWeekStartOf(startedAt, LA).getTime())
    expect(since.getTime()).not.toBe(trainingWeekStartOf(startedAt, BRISBANE).getTime())
  })
})

describe('what #4178 changed for the Coach\'s lift-preference write (#4179 item 2)', () => {
  it('a relative rep request in an AI-planned program\'s stored deload is refused in plain words', async () => {
    const r = repo('ai_dynamic', { phase: 'deload' })
    const base = await baseRepsFor(ctx, none, moreReps, async () => r as never, 'user-1', todayInTz(BRISBANE), BRISBANE)
    expect(base).toBeNull()
    expect(workOutChange(none, moreReps, base)).toEqual({ ok: false, refusal: 'There is no plan yet to work the reps out from. Say the range, like 12-15.' })
  })

  it('an AI-planned program with no driving plan, in a confirmed early-deload week, reads "deload or a test"', async () => {
    const today = todayInTz(BRISBANE)
    const line = await liftLine(emptyDb, repo('ai_dynamic', { earlyDeloadWeekStart: today }) as never, 'user-1', { ...target, phaseMode: 'ai_dynamic' } as never, BRISBANE, today)
    expect(line).toBe('Bench Press · next session is a deload or a test')
  })
})
