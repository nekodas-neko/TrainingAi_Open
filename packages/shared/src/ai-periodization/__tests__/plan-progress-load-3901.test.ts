/**
 * #3901: the loader that gathers the reader's inputs from the repository. Read only; the repository is a stub.
 */
import { describe, it, expect } from 'vitest'
import type { SessionReadLog, SessionReadSet } from '../session-read'
import type { PhaseRow } from '../program-phase'
import { programPhaseView } from '../program-phase'
import { loadPlanProgress, planProgressLifts } from '../plan-progress-load'
import { PLAN_PROGRESS_MAX_WEEKS } from '../plan-progress'

const TZ = 'Australia/Brisbane'
const at = (local: string) => new Date(`${local}+10:00`)
const NOW = at('2026-06-17T10:00:00')
const START = at('2026-06-01T00:00:00')

const program = {
  id: 'p', trainingGoal: 'strength',
  sessions: [
    { id: 'upper', exercises: [{ exerciseName: 'Bench', exerciseRole: 'primary' }, { exerciseName: 'Curl', exerciseRole: 'accessory' }] },
    { id: 'lower', exercises: [{ exerciseName: 'Squat', exerciseRole: 'primary' }, { exerciseName: 'Bench', exerciseRole: 'accessory' }] },
  ],
} as unknown as Parameters<typeof loadPlanProgress>[2]

const row = (start: Date): PhaseRow[] => [{ programSessionId: 'upper', phase: 'accumulation', phaseStartedAt: start, sessionsInPhase: 0, baselineComplete: true, pendingTransition: null }]
const set = (n: number, over: Partial<SessionReadSet> = {}): SessionReadSet => ({
  setNumber: n, reps: 5, weightKg: 100, plannedReps: 5, plannedWeightKg: 100, plannedPct: 80, restTimeSec: 180, plannedRestSec: 180, rpe: null, rpeSource: null, ...over,
})
const benchLog = (day: string): SessionReadLog => ({
  exerciseLogId: 'el', workoutSessionId: `ws-${day}`, programSessionId: 'upper', exerciseName: 'Bench', loggedAt: at(`${day}T12:00:00`),
  estimated1rm: 125, exerciseDeloaded: false, exerciseType: 'barbell',
  session: { completed: true, isEarlyDeload: false, wasOverride: false, intensityMode: null, phaseType: 'normal', hrDense: null },
  effortVsPlan: null, effortSource: null, sets: [set(1), set(2), set(3)],
})

function repo(over: { states?: unknown[]; onLogs?: (from: Date, to: Date) => void } = {}) {
  const reads: string[] = []
  return {
    reads,
    repo: {
      getSessionReadLogs: async (u: string, from: Date, to: Date) => { reads.push(`logs:${u}`); over.onLogs?.(from, to); return [benchLog('2026-06-02')] },
      getExerciseEquipment: async () => ({ Bench: ['barbell'], Squat: ['barbell'], Curl: ['dumbbell'] }),
      listSessionPeriodizationForProgram: async (u: string) => { reads.push(`states:${u}`); return (over.states ?? []) as never },
    },
  }
}

describe('planProgressLifts', () => {
  it('lists each lift once, by name, with the role it is first listed with', () => {
    const lifts = planProgressLifts(program, { Bench: ['barbell'], Curl: ['dumbbell'] })
    expect(lifts.map(l => [l.exerciseName, l.role])).toEqual([['Bench', 'primary'], ['Curl', 'accessory'], ['Squat', 'primary']])
    expect(lifts[0].weightStepKg).toBeGreaterThan(0)
    expect(lifts[0].repCeiling).toBeGreaterThan(0)
  })
})

describe('loadPlanProgress', () => {
  const view = programPhaseView(row(START), [{ programSessionId: 'upper', completedAt: at('2026-06-02T12:00:00') }], TZ, NOW)

  it('reads the logs, scoped to the user, and runs the reader over them', async () => {
    const r = repo()
    const p = await loadPlanProgress(r.repo, 'u-1', program, view, TZ, NOW)
    expect(r.reads).toEqual(['logs:u-1'])
    expect(p.lifts.map(l => l.exerciseName)).toEqual(['Bench', 'Squat'])
    expect(p.lifts[0].sessions).toHaveLength(1)
    expect(p.nextTime).toEqual([])
  })

  it('reads the stored plans only when asked for what changes next time', async () => {
    const plan = (over: object = {}) => ({
      programSessionId: 'upper', phase: 'accumulation', phaseStartedAt: START, prescriptionStatus: 'pending',
      prescriptionExpiresAt: new Date(NOW.getTime() + 86_400_000),
      prescription: { phase: 'accumulation', phaseAction: 'stay', exercises: [{ sessionExerciseId: 'e', name: 'Bench', sets: 3, reps: 5, pct: 82, restSec: 180 }] },
      ...over,
    })
    const r = repo({ states: [plan()] })
    const p = await loadPlanProgress(r.repo, 'u-1', program, view, TZ, NOW, { withNextBars: true })
    expect(r.reads).toEqual(['logs:u-1', 'states:u-1'])
    // 82% of the latest estimate (125 kg) rounded up to the plate step: 102.5 → above the 100 kg planned last time.
    expect(p.nextTime).toEqual([expect.objectContaining({ exerciseName: 'Bench', direction: 'up', fromKg: 100, toKg: 102.5, sets: 3, reps: 5 })])
  })

  describe('a lift in two session types (#4249)', () => {
    // Bench is in `upper` (3 × 5 at 82%) and in `lower` (4 × 8 at 60%).
    const stored = (programSessionId: string, sets: number, reps: number, pct: number) => ({
      programSessionId, phase: 'accumulation', phaseStartedAt: START, prescriptionStatus: 'pending',
      prescriptionExpiresAt: new Date(NOW.getTime() + 86_400_000),
      prescription: { phase: 'accumulation', phaseAction: 'stay', exercises: [{ sessionExerciseId: 'e', name: 'Bench', sets, reps, pct, restSec: 180 }] },
    })
    const states = [stored('upper', 3, 5, 82), stored('lower', 4, 8, 60)]
    const bench = async (completions: { programSessionId: string; completedAt: Date }[]) => {
      const v = programPhaseView(row(START), completions, TZ, NOW)
      const p = await loadPlanProgress(repo({ states }).repo, 'u-1', program, v, TZ, NOW, { withNextBars: true })
      return p.nextTime.find(c => c.exerciseName === 'Bench')
    }

    it('reads the plan of the type trained next, first in program order when none is trained yet', async () => {
      expect(await bench([])).toEqual(expect.objectContaining({ sets: 3, reps: 5, toKg: 102.5 }))
    })

    it('reads the other type once one has been trained this week', async () => {
      const upperDone = [{ programSessionId: 'upper', completedAt: at('2026-06-16T12:00:00') }]
      // 60% of 125 kg, to the plate step.
      expect(await bench(upperDone)).toEqual(expect.objectContaining({ sets: 4, reps: 8, toKg: 75 }))
    })

    it('reads the type trained most recently when every type has been trained this week', async () => {
      const both = [
        { programSessionId: 'lower', completedAt: at('2026-06-15T12:00:00') },
        { programSessionId: 'upper', completedAt: at('2026-06-16T12:00:00') },
      ]
      expect(await bench(both)).toEqual(expect.objectContaining({ sets: 3, reps: 5 }))
    })
  })

  it('an aged-out plan is not "next time"', async () => {
    const aged = { programSessionId: 'upper', phase: 'accumulation', phaseStartedAt: START, prescriptionStatus: 'pending',
      prescriptionExpiresAt: new Date(NOW.getTime() - 1000),
      prescription: { phase: 'accumulation', phaseAction: 'stay', exercises: [{ sessionExerciseId: 'e', name: 'Bench', sets: 3, reps: 5, pct: 82, restSec: 180 }] } }
    const p = await loadPlanProgress(repo({ states: [aged] }).repo, 'u-1', program, view, TZ, NOW, { withNextBars: true })
    expect(p.nextTime).toEqual([])
  })

  it('reads a bounded range of logs, however long ago the phase began', async () => {
    const seen: Date[] = []
    const ancient = programPhaseView(row(new Date(0)), [], TZ, NOW)
    await loadPlanProgress(repo({ onLogs: from => seen.push(from) }).repo, 'u-1', program, ancient, TZ, NOW)
    const days = (NOW.getTime() - seen[0].getTime()) / 86_400_000
    expect(days).toBeLessThanOrEqual(7 * PLAN_PROGRESS_MAX_WEEKS + 15)
    expect(days).toBeGreaterThan(90)
  })

  it('reads 90 days for a phase that began recently', async () => {
    const seen: Date[] = []
    await loadPlanProgress(repo({ onLogs: from => seen.push(from) }).repo, 'u-1', program, view, TZ, NOW)
    expect(Math.round((NOW.getTime() - seen[0].getTime()) / 86_400_000)).toBe(90)
  })
})
