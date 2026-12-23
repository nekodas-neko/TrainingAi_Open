/**
 * #4289: the AI could move a program on after a single week. A move made before the phase's window is
 * used up now also needs the signed eligibility rules, checked in code. The window cap is not asked,
 * so no phase can be stuck. The model is mocked (0 real calls). Made-up lifts and numbers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { AiPrescription, PeriodizationPhase, PrescriptionStatus } from '@trainingai/shared/types/ai-periodization'
import type { PrescriptionSignals } from '../signals'
import type { WorkoutRepository } from '@/lib/data/repository'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { programMoveMark, PROGRAM_PHASE_CAP_WEEKS, NEXT_PROGRAM_PHASE } from '../program-phase'
import { earlyMoveBlocker } from '../phase-guards'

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
function program(kind: Kind, phase: PeriodizationPhase = 'accumulation', weeksDone = 2) {
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(NOW)
  const weekday = (new Date(`${todayStr}T12:00:00Z`).getUTCDay() + 6) % 7
  const thisMonday = shiftDateStr(todayStr, -weekday)
  const startDay = shiftDateStr(thisMonday, -7 * weeksDone)
  const start = dateStrMidnightInTz(startDay, TZ)
  const completions = Array.from({ length: weeksDone }, (_, i) => ({
    programSessionId: 'legs', completedAt: new Date(dateStrMidnightInTz(shiftDateStr(startDay, 7 * i + 2), TZ).getTime() + 12 * 3_600_000),
  }))
  const base = (id: string): Row => ({
    programSessionId: id, phase, phaseStartedAt: start, sessionsInPhase: 2, baselineComplete: true,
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
    listModelPhaseAnswers: async (_u: string, ids: string[]) => ids.map(programSessionId => ({
      programSessionId, createdAt: new Date(NOW.getTime() - 3 * 3_600_000),
      phase: NEXT_PROGRAM_PHASE[phase as keyof typeof NEXT_PROGRAM_PHASE], phaseAction: 'transition_recommended',
    })),
    setProgramPhase: async () => true,
    setProgramPendingTransition: async () => undefined,
    realignProgramPhase: async () => undefined,
    voidSessionPrescription: async () => undefined,
    recordPrescriptionShadow: async () => undefined,
    listUnfinishedLoggedSessions: async () => [],
    advanceProgramPhase: async () => null,
    advancePhase: async () => undefined,
    storePrescription: async (_u: string, id: string, prescription: AiPrescription, _e: Date, status: PrescriptionStatus) => {
      Object.assign(db.get(id)!, { prescription, prescriptionStatus: status })
      return true
    },
  }
  const repo = new Proxy({}, { get: (_t, prop: string) => known[prop] ?? (async () => undefined) }) as WorkoutRepository
  completions.push(...['legs', 'pull'].map(id => ({ programSessionId: id, completedAt: new Date(NOW.getTime() - 3_600_000) })))
  const moves: string[] = []
  known.advanceProgramPhase = async (_u: string, _id: string, to: string) => { moves.push(to); return { phaseStartedAt: new Date() } }
  const user = `u-4289-${++users}`
  return { db, moves, run: () => generatePrescriptionForSession(user, 'push', repo, TZ) }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  mocks.calls = 0
  mocks.signals = signals()
  mocks.answer = deloadAnswer()
})
afterEach(() => vi.useRealTimers())

const ok = (r: Awaited<ReturnType<typeof generatePrescriptionForSession>>) => {
  if (!r.ok) throw new Error(`generation failed: ${r.error}`)
  return r
}
const rowOf = (p: AiPrescription, id: string) => p.exercises.find(e => e.sessionExerciseId === id)!

const move = (to: string) => ({ ...stayAnswer(), phase: to, phase_action: 'transition_recommended' })
const run = async (phase: PeriodizationPhase, weeksDone: number, over: Partial<PrescriptionSignals> = {}, answer?: unknown) => {
  mocks.signals = signals({ phase, ...over })
  mocks.answer = answer ?? move(NEXT_PROGRAM_PHASE[phase as keyof typeof NEXT_PROGRAM_PHASE])
  const h = program('ai_dynamic', phase, weeksDone)
  const r = ok(await h.run())
  return { r, moves: h.moves }
}
const falling = [exercise('p', 'primary', 'quadriceps', { rm1Trend: 'down' }), exercise('s', 'secondary', 'back', { rm1Trend: 'down' }), exercise('a', 'accessory', 'biceps')]
const harder = { rpeTrend: { avgActual: 9, avgExpected: 8, delta: 1 } }

describe('#4289 — an early phase move needs the floors', () => {
  it('after one week the model cannot move the program on', async () => {
    const { r, moves } = await run('accumulation', 1)
    expect(moves).toEqual([])
    expect(r.prescription.phase).toBe('accumulation')
    expect(r.prescription.phaseAction).toBe('stay')
    expect(r.prescription.reasoning).toContain('1 of its 4 training weeks')
  })

  it('at the floor weeks it moves', async () => {
    expect((await run('accumulation', 4)).moves).toEqual(['intensification'])
  })

  it.each([
    ['rated harder than planned', harder],
    ['falling one-rep maxes', { exercises: falling }],
  ])('at the floor weeks, sets %s hold it', async (_label, over) => {
    const { r, moves } = await run('accumulation', 4, over)
    expect(moves).toEqual([])
    expect(r.prescription.phaseAction).toBe('stay')
  })

  it('a signal with no data blocks nothing', () => {
    expect(earlyMoveBlocker({ phase: 'accumulation', trainingWeeksDone: 4, floorWeeks: 4, rpeDelta: null, rm1Trend: null })).toBeNull()
  })

  it('realisation and deload move on their floor weeks alone', () => {
    for (const phase of ['realisation', 'deload'] as const) {
      expect(earlyMoveBlocker({ phase, trainingWeeksDone: 2, floorWeeks: 2, rpeDelta: 3, rm1Trend: 'down' })).toBeNull()
    }
  })

  it.each(['accumulation', 'intensification', 'realisation'] as const)('%s can always be left: its window cap moves it however the signals read', async phase => {
    const { r } = await run(phase, PROGRAM_PHASE_CAP_WEEKS[phase], { ...harder, exercises: falling }, { ...stayAnswer(), phase })
    expect(r.prescription.phase).toBe(NEXT_PROGRAM_PHASE[phase])
  })
})
