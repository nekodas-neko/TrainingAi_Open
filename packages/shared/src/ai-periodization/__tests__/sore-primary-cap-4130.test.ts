/**
 * #4130: a sore muscle lightens only the lifts that train it. The read-time role cap followed a
 * primary that had been lightened for soreness, so the second read of the day halved lifts the first
 * read had left alone, and generation did the same. The cap now anchors on the load the primary would
 * have had. The model is mocked (0 real calls). Made-up lifts and numbers.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AiPrescription, PeriodizationPhase, PrescriptionStatus } from '@trainingai/shared/types/ai-periodization'
import type { PrescriptionSignals } from '../signals'
import type { WorkoutRepository } from '@/lib/data/repository'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { programMoveMark } from '../program-phase'
import { reevaluatePrescriptionForToday, type ReevaluationSignals } from '../reevaluate'
import { normalizeStoredPrescription } from '../reconcile-prescription'

const mocks = vi.hoisted(() => ({ signals: null as unknown, answer: null as unknown, calls: 0 }))
vi.mock('../signals', async importOriginal => ({
  ...(await importOriginal<typeof import('../signals')>()),
  aggregateSignals: async () => structuredClone(mocks.signals),
}))
vi.mock('ai', async importOriginal => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateObject: async () => { mocks.calls++; return { object: structuredClone(mocks.answer) } },
}))
vi.mock('@/lib/ai/instrument', () => ({
  loggedGenerateObject: async (_meta: unknown, run: (s: undefined, settings: object) => Promise<unknown>) => run(undefined, {}),
}))
const { generatePrescriptionForSession } = await import('../generate-prescription')

const TZ = 'Australia/Brisbane'
const NOW = new Date('2026-11-25T12:00:00+10:00') // Wednesday, Brisbane
holdClockAtMiddayOf('2026-11-25', TZ)
type Kind = 'ai_dynamic' | 'automatic' | 'manual'
type Ex = PrescriptionSignals['exercises'][number]

const exercise = (id: string, role: string, muscle: string, over: Partial<Ex> = {}): Ex => ({
  sessionExerciseId: id, name: `Lift ${id}`, role, muscleGroups: [muscle],
  muscleAssignments: [{ muscle, role: 'main' }], baseline1rm: 100, current1rm: 100, latest1rm: 100,
  exerciseType: null, rm1Trend: 'flat', rm1ChangeKg: 0, avgSetDurationSec: 45, timeProfile: null,
  equipment: role === 'primary' ? ['barbell'] : ['cable'], transitionSec: 240, plateau: false,
  rpeDelta: null, repCompletionRate: null,
  baseSets: [{ pct: 75, reps: 6, restSec: 150 }, { pct: 75, reps: 6, restSec: 150 }, { pct: 75, reps: 6, restSec: 150 }],
  ...over,
} as Ex)

const signals = (over: Partial<PrescriptionSignals> = {}, exs?: Ex[]): PrescriptionSignals => ({
  trainingGoal: 'strength', autoApplyPrescriptions: false, effectiveTimeBudgetMin: 90,
  exercises: exs ?? [exercise('p', 'primary', 'quadriceps'), exercise('s', 'secondary', 'back'), exercise('a', 'accessory', 'biceps')],
  phase: 'accumulation', sessionsInPhase: 2, hoursSinceLastSession: 48, consecutiveSessionDaysOfThisType: 0,
  soreMusclesInSession: [], recentlyTrainedMusclesInSession: [], soreMusclesOutOfSession: [],
  sorenessLogDate: 'none', activeInjuredMusclesInSession: [], morningCheckin: null, rpeTrend: null,
  repCompletionRate: null, weeklyTargets: {}, weeklyLogged: {}, volumeBudgetPerMuscleGroup: {}, acwr: null,
  sleepTrend: null, hrvTrend: null, spo2Trend: null, illness: null, externalReadiness: null,
  confidenceTier: 1, confidence: 0.9, confidenceReasons: ['Test reason'], selfReportedSick: false, sleepScoreTrend: null,
  tempZ: null, trainingLoadOts: null, trainingLoadHigh: null, resilienceLevel: null,
  ...over,
} as unknown as PrescriptionSignals)

const deloadAnswer = (pct = 55, reps = 6) => ({
  phase: 'deload', phase_action: 'deload_recommended', deload: true, confidence: 0.95, reasoning: 'Model says take it easy.',
  exercises: [
    { session_exercise_id: 'p', name: 'Lift p', sets: 2, reps, pct, rest_sec: 90 },
    { session_exercise_id: 's', name: 'Lift s', sets: 2, reps: reps + 2, pct: pct - 5, rest_sec: 90 },
    { session_exercise_id: 'a', name: 'Lift a', sets: 2, reps: 12, pct: 45, rest_sec: 60 },
  ],
})
const stayAnswer = () => ({ ...deloadAnswer(72), phase: 'accumulation', phase_action: 'stay', deload: false })

interface Row {
  programSessionId: string; phase: PeriodizationPhase; phaseStartedAt: Date; sessionsInPhase: number
  baselineComplete: boolean; pendingTransition: ReturnType<typeof programMoveMark> | null
  prescription: AiPrescription | null; prescriptionStatus: PrescriptionStatus
  prescriptionExpiresAt: Date | null; prescriptionGeneratedAt: Date | null; preEmergencyDeloadPhase: null
}

let users = 0
/** One program of three session types, all in accumulation with two training weeks done; 'push' is planned. */
function program(kind: Kind, phase: PeriodizationPhase = 'accumulation') {
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(NOW)
  const weekday = (new Date(`${todayStr}T12:00:00Z`).getUTCDay() + 6) % 7
  const thisMonday = shiftDateStr(todayStr, -weekday)
  const startDay = shiftDateStr(thisMonday, -14)
  const start = dateStrMidnightInTz(startDay, TZ)
  const completions = [0, 1].map(i => ({
    programSessionId: 'legs', completedAt: new Date(dateStrMidnightInTz(shiftDateStr(startDay, 7 * i + 2), TZ).getTime() + 12 * 3_600_000),
  }))
  const base = (id: string): Row => ({
    programSessionId: id, phase, phaseStartedAt: phase === 'deload' ? dateStrMidnightInTz(thisMonday, TZ) : start, sessionsInPhase: phase === 'deload' ? 0 : 2, baselineComplete: true,
    pendingTransition: programMoveMark(phase),
    prescription: null, prescriptionStatus: 'consumed', prescriptionExpiresAt: null, prescriptionGeneratedAt: null,
    preEmergencyDeloadPhase: null,
  })
  const db = new Map<string, Row>(['push', 'legs', 'pull'].map(id => [id, base(id)]))
  const known: Record<string, unknown> = {
    getActiveProgramWithStructureStamp: async () => ({
      program: { id: 'prog', phaseMode: kind, trainingGoal: 'strength', sessions: ['push', 'legs', 'pull'].map(id => ({ id, timeBudgetMinutes: 90, exercises: [] })) },
      structure: 'stamp',
    }),
    getCheckinSessionBudgetMin: async () => null,
    ensureSessionPeriodization: async (_u: string, id: string) => ({ ...db.get(id)! }),
    getSessionPeriodization: async (_u: string, id: string) => ({ ...db.get(id)! }),
    reconcileSessionsInPhase: async () => undefined,
    listSessionPeriodizationForProgram: async () => [...db.values()].map(r => ({ ...r })),
    listProgramCompletions: async () => completions,
    listModelPhaseAnswers: async () => [],
    setProgramPhase: async () => true,
    setProgramPendingTransition: async () => undefined,
    realignProgramPhase: async () => undefined,
    voidSessionPrescription: async () => undefined,
    recordPrescriptionShadow: async () => undefined,
    listUnfinishedLoggedSessions: async () => [],
    advanceProgramPhase: async () => null,
    advancePhase: async () => undefined,
    storePrescription: async (_u: string, id: string, prescription: AiPrescription, expiresAt: Date, status: PrescriptionStatus, generatedFor: { phase: string; phaseStartedAt: Date }) => {
      const r = db.get(id)!
      if (r.phase !== generatedFor.phase || r.phaseStartedAt.getTime() !== generatedFor.phaseStartedAt.getTime()) return false
      Object.assign(r, { prescription, prescriptionStatus: status, prescriptionExpiresAt: expiresAt, prescriptionGeneratedAt: new Date() })
      return true
    },
  }
  const repo = new Proxy({}, { get: (_t, prop: string) => known[prop] ?? (async () => undefined) }) as WorkoutRepository
  const user = `u-4130-${++users}`
  return { db, run: () => generatePrescriptionForSession(user, 'push', repo, TZ) }
}

beforeEach(() => {
  mocks.calls = 0
  mocks.signals = signals()
  mocks.answer = deloadAnswer()
})

const ok = (r: Awaited<ReturnType<typeof generatePrescriptionForSession>>) => {
  if (!r.ok) throw new Error(`generation failed: ${r.error}`)
  return r
}
const rowOf = (p: AiPrescription, id: string) => p.exercises.find(e => e.sessionExerciseId === id)!

const roles = new Map([['p', 'primary'], ['s', 'secondary'], ['a', 'accessory']])
const read = (p: AiPrescription) => normalizeStoredPrescription(p, 'accumulation', roles)
const loads = (p: AiPrescription) => p.exercises.map(e => [e.sessionExerciseId, e.pct])

const plan = (pcts: [number, number, number] = [72, 80, 45]): AiPrescription => ({
  phase: 'accumulation', phaseAction: 'stay', deload: false, confidence: 0.9, reasoning: 'r',
  exercises: (['p', 's', 'a'] as const).map((id, i) => ({
    sessionExerciseId: id, name: `Lift ${id}`, sets: 3, reps: 6, pct: pcts[i], restSec: 150,
  })),
}) as unknown as AiPrescription

const today = (over: Partial<ReevaluationSignals> = {}): ReevaluationSignals => ({
  soreMusclesInSession: ['quadriceps'], hoursSinceLastSession: 48, activeInjuredMusclesInSession: [],
  trainingGoal: 'strength', illnessFlag: null, selfReportedSick: false,
  exercises: [['p', 'quadriceps'], ['s', 'back'], ['a', 'biceps']].map(([id, muscle]) => ({
    sessionExerciseId: id, name: `Lift ${id}`, muscleAssignments: [{ muscle, role: 'main' as const }],
  })),
  ...over,
})
const state = (prescription: AiPrescription) => ({
  phase: 'accumulation' as const, prescription, prescriptionStatus: 'auto_applied' as const,
  prescriptionExpiresAt: new Date(NOW.getTime() + 86_400_000), sessionsInPhase: 2, programDeload: null,
})
const reevaluate = (p: AiPrescription, s: ReevaluationSignals) => reevaluatePrescriptionForToday(p, s, state(p)).prescription

describe('#4130 — the first read, the second read and tomorrow show the same loads', () => {
  it('a stored plan re-read after the primary was lightened keeps the other lifts where the first read had them', () => {
    const first = reevaluate(read(plan()), today())
    // The secondary was capped at the primary's full 72, not at its lightened 50.
    expect(loads(first)).toEqual([['p', 50], ['s', 72], ['a', 45]])
    const second = read(structuredClone(first))
    expect(loads(second)).toEqual(loads(first))
    // Tomorrow, nothing sore: the primary goes back and nothing else moves.
    const tomorrow = read(reevaluate(second, today({ soreMusclesInSession: [] })))
    expect(loads(tomorrow)).toEqual([['p', 72], ['s', 72], ['a', 45]])
  })

  it('a plan generated with a sore primary does not lighten the other lifts, on either read', async () => {
    mocks.signals = signals({ soreMusclesInSession: ['quadriceps'] })
    const answer = stayAnswer()
    answer.exercises[1].pct = 72
    answer.exercises[2].pct = 45
    mocks.answer = answer
    const h = program('ai_dynamic')
    ok(await h.run())
    const stored = h.db.get('push')!.prescription!
    expect(rowOf(stored, 'p').pct).toBe(50)
    expect(rowOf(stored, 's').pct).toBeGreaterThan(50)
    expect(loads(read(structuredClone(stored)))).toEqual(loads(stored))
  })

  it('the cap still applies to a plan nothing lightened', () => {
    expect(loads(read(plan()))).toEqual([['p', 72], ['s', 72], ['a', 45]])
  })

  it('a deload plan is not re-anchored on the program numbers kept for Full', () => {
    const p = plan([50, 60, 45])
    p.deload = true
    p.exercises[0] = { ...p.exercises[0], deloaded: true, preDeload: { sets: 3, reps: 6, pct: 75, restSec: 150 } }
    expect(loads(read(p))).toEqual([['p', 50], ['s', 50], ['a', 45]])
  })
})

describe('#4130 — an injury limit never loosens', () => {
  it('no lift ends above its own stored load, or above what an un-sore day gives it', () => {
    // The model held the secondary back for an injury (40) and wrote the rest as usual.
    for (const pcts of [[72, 40, 45], [72, 80, 90], [60, 40, 85]] as [number, number, number][]) {
      const stored = plan(pcts)
      const unsore = read(stored)
      const injured = today({ activeInjuredMusclesInSession: ['back'] })
      const sore = read(reevaluate(read(stored), injured))
      for (const row of sore.exercises) {
        expect(row.pct).toBeLessThanOrEqual(rowOf(stored, row.sessionExerciseId).pct)
        expect(row.pct).toBeLessThanOrEqual(rowOf(unsore, row.sessionExerciseId).pct)
      }
    }
  })

  it('a primary the model held back for an injury, not lightened for soreness, still caps the rest', () => {
    expect(loads(read(plan([50, 80, 60])))).toEqual([['p', 50], ['s', 50], ['a', 50]])
  })
})
