/**
 * #4289: a back-off that cut a load by 5% could be rounded up to the bar it started from, with the note
 * still saying "−5% load". The plan now lands on the plate step below and the note says what is shown.
 * The model is mocked (0 real calls). Made-up lifts and numbers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { AiPrescription, PeriodizationPhase, PrescriptionStatus } from '@trainingai/shared/types/ai-periodization'
import type { PrescriptionSignals } from '../signals'
import type { WorkoutRepository } from '@/lib/data/repository'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { prescribedBar, plannedLoad } from '@trainingai/shared/workout/load-rounding'
import { programMoveMark } from '../program-phase'
import { roundCutDown } from '../cut-load'

const BASIS = 76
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
  known.listPersonalRecords = async () => new Map(['p', 's', 'a'].map(id => [`Lift ${id}`, BASIS]))
  known.getLastRealOneRmBatch = async () => new Map()
  known.getExerciseEstimates = async () => []
  const user = `u-cut-${++users}`
  return { db, run: () => generatePrescriptionForSession(user, 'push', repo, TZ) }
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

const NOTE = '−5% load — RPE ran high while your 1RM slipped'
const bar = (pct: number) => prescribedBar(BASIS, pct, ['barbell'])!

describe('#4289 — a cut load is never rounded back up', () => {
  it('a generated plan lands a step below the uncut bar, and the note says that percentage', async () => {
    // 72% of 76 kg is a 55 kg bar; 5% off is 68.4%, which the barbell step used to round back to 55.
    mocks.signals = signals({}, [
      exercise('p', 'primary', 'quadriceps', { rpeDelta: 2, rm1Trend: 'down' }),
      exercise('s', 'secondary', 'back'), exercise('a', 'accessory', 'biceps'),
    ])
    mocks.answer = stayAnswer()
    const h = program('ai_dynamic')
    ok(await h.run())
    const row = rowOf(h.db.get('push')!.prescription!, 'p')
    expect(bar(72)).toBe(55)
    expect(bar(row.pct)).toBe(50)
    expect(row.autoregNote).toBe('−9.1% load — RPE ran high while your 1RM slipped')
  })

  it('the step is the equipment\'s, in kg and in the pounds the phone rounds from it', () => {
    for (const equipment of [['barbell'], ['dumbbell']]) {
      for (let basis = 12; basis <= 200; basis += 3.5) {
        const before = prescribedBar(basis, 72, equipment)!
        const { pct } = roundCutDown({ pct: 68.5, uncutPct: 72, note: NOTE, basisKg: basis, equipment })
        const after = prescribedBar(basis, pct, equipment)!
        if (before <= 5) continue
        expect(after).toBeLessThan(before)
        expect(after).toBeLessThanOrEqual(Math.max(5, basis * 0.685) + 1e-9)
        expect(plannedLoad(after, 'lb').value).toBeLessThan(plannedLoad(before, 'lb').value)
      }
    }
  })

  it('says nothing when there is no cut to show', () => {
    // At the smallest bar, and where a later rule put the load back.
    expect(roundCutDown({ pct: 68.5, uncutPct: 72, note: NOTE, basisKg: 6, equipment: ['dumbbell'] }).note).toBeUndefined()
    expect(roundCutDown({ pct: 72, uncutPct: 72, note: NOTE, basisKg: 100, equipment: ['barbell'] })).toEqual({ pct: 72 })
  })

  it('with no strength basis, leaves the row as it is', () => {
    expect(roundCutDown({ pct: 68.5, uncutPct: 72, note: NOTE, basisKg: null, equipment: [] })).toEqual({ pct: 68.5, note: NOTE })
  })
})
