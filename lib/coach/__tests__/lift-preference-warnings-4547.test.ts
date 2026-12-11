// #4547. The two lift-preference reads that swallow a failed typed-starting-1RM read each log it once,
// with the cause scrubbed of its bound parameters (the reason is in the logs, the value is not).
// Stubbed reads, no database. Made-up names and numbers.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { todayInTz } from '@trainingai/shared/date-utils'
import { readBasisInputs, staticNextExercise, type BasisReads } from '@/lib/coach/domains/lift-preference'
import { safeErrorText } from '@/lib/observability/scrub-params'

const TZ = 'Australia/Brisbane'
const NAME = 'Made Up Press'
const cause = () => new Error('Failed query: select "estimated_1rm" from "exercise_estimates" where "user_id" = $1\nparams: secret-param-4547')
const warnings = (warn: { mock: { calls: unknown[][] } }, site: string) => warn.mock.calls.filter(call => String(call[0]).includes(site))

afterEach(() => vi.restoreAllMocks())

describe('swallowed typed-starting-1RM reads are logged once with a scrubbed cause (#4547)', () => {
  it('the lift basis (a preview or an apply)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const reads = {
      getLastRealOneRmBatch: async () => new Map(),
      listPersonalRecords: async () => new Map([[NAME, 85]]),
      getExerciseEstimates: async () => { throw cause() },
    } as unknown as BasisReads
    const basis = await readBasisInputs(reads, 'u', NAME)
    expect(basis.estimatesLost).toBe(true)
    const calls = warnings(warn, 'for the lift basis')
    expect(calls).toHaveLength(1)
    expect(calls[0][1]).toBe(safeErrorText(cause()))
    expect(String(calls[0][1])).not.toContain('secret-param-4547')
  })

  it('the next exercise the Coach reads from the program', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const session = {
      id: 'sess-1', programId: 'prog-1', name: 'Push', position: 0, timeBudgetMinutes: 60,
      exercises: [{ id: 'ex-p', sessionId: 'sess-1', exerciseName: NAME, styleId: 'style-main', position: 0, exerciseRole: 'primary', muscleGroups: [] }],
    }
    const reads = {
      getActiveProgram: async () => ({ id: 'prog-1', userId: 'u', phaseMode: 'manual', trainingGoal: 'strength', sessions: [session] }),
      listProgressionStyles: async () => [{ id: 'style-main', name: 'Main', sets: [{ pct: 80, reps: 8, restSec: 120, useFor1rm: true }] }],
      listExerciseLibrary: async () => [{ id: 'lib-1', name: NAME, exerciseType: 'weighted', equipment: ['barbell'], muscles: [] }],
      getProgramPhaseState: async () => ({ phases: [], sessionCounts: new Map() }),
      getLastExerciseLogsBatch: async () => new Map(),
      getLastRealOneRmBatch: async () => new Map(),
      getExerciseEstimates: async () => { throw cause() },
      listPersonalRecords: async () => new Map(),
      listExercisePreferences: async () => new Map(),
      getSessionPeriodization: async () => null,
      listSessionPeriodizationForProgram: async () => [],
      listProgramCompletions: async () => [],
      listUnfinishedLoggedSessions: async () => [],
    } as never
    const target = { id: 'ex-p', sessionId: 'sess-1', exerciseName: NAME, exerciseId: null, styleId: 'style-main', position: 0, muscleGroups: [], exerciseRole: 'primary', sessionName: 'Push', programId: 'prog-1', accessoryPhaseStyled: false, phaseMode: 'manual' } as never
    const out = await staticNextExercise(reads, 'u', target, todayInTz(TZ), undefined, TZ)
    expect(out?.estimatesLost).toBe(true)
    const calls = warnings(warn, 'for the next exercise')
    expect(calls).toHaveLength(1)
    expect(calls[0][1]).toBe(safeErrorText(cause()))
    expect(String(calls[0][1])).not.toContain('secret-param-4547')
  })
})
