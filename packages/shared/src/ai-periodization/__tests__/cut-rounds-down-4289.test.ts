/**
 * #4289: a back-off that cut a load by 5% could be rounded up to the bar it started from, with the note
 * still saying "−5% load". The plan now lands on the plate step below and the note says what is shown.
 * The model is mocked (0 real calls). Made-up lifts and numbers.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AiPrescription, PeriodizationPhase, PrescriptionStatus } from '@trainingai/shared/types/ai-periodization'
import type { PrescriptionSignals } from '../signals'
import type { WorkoutRepository } from '@/lib/data/repository'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { prescribedBar, plannedLoad } from '@trainingai/shared/workout/load-rounding'
import { programMoveMark } from '../program-phase'
import { restateCutNote, roundCutDown } from '../cut-load'
import { normalizeStoredPrescription } from '../reconcile-prescription'
import { restatePlanRow } from '../lift-preference-restate'

const BASIS = 76
let primaryBasis = BASIS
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
  known.listPersonalRecords = async () => new Map(['p', 's', 'a'].map(id => [`Lift ${id}`, id === 'p' ? primaryBasis : BASIS]))
  known.getLastRealOneRmBatch = async () => new Map()
  known.getExerciseEstimates = async () => []
  const user = `u-cut-${++users}`
  return { db, run: () => generatePrescriptionForSession(user, 'push', repo, TZ) }
}

beforeEach(() => {
  mocks.calls = 0
  primaryBasis = BASIS
  mocks.signals = signals()
  mocks.answer = deloadAnswer()
})

const ok = (r: Awaited<ReturnType<typeof generatePrescriptionForSession>>) => {
  if (!r.ok) throw new Error(`generation failed: ${r.error}`)
  return r
}
const rowOf = (p: AiPrescription, id: string) => p.exercises.find(e => e.sessionExerciseId === id)!

const NOTE = '−5% load — RPE ran high while your 1RM slipped'
const bar = (pct: number, equipment = ['barbell']) => prescribedBar(BASIS, pct, equipment)!
const roles = new Map([['p', 'primary'], ['s', 'secondary'], ['a', 'accessory']])
const read = (p: AiPrescription) => normalizeStoredPrescription(p, 'accumulation', roles)
const loads = (p: AiPrescription) => p.exercises.map(e => [e.sessionExerciseId, e.pct])

const CUT = { rpeDelta: 2, rm1Trend: 'down' as const }
const lifts = (primary: Partial<Ex> = CUT, secondary: Partial<Ex> = {}) => signals({}, [
  exercise('p', 'primary', 'quadriceps', primary),
  exercise('s', 'secondary', 'back', secondary), exercise('a', 'accessory', 'biceps'),
])
const answer = (p: number, s: number, a: number) => {
  const out = stayAnswer()
  ;[p, s, a].forEach((pct, i) => { out.exercises[i].pct = pct })
  return out
}
async function generate() {
  const h = program('ai_dynamic')
  ok(await h.run())
  return h.db.get('push')!.prescription!
}
const preference = (over: object) => ({
  liftPreference: { preference: { repRange: null, restSec: null, oneShot: null, ...over }, basisKg: BASIS },
}) as Partial<Ex>

describe('#4289 — a cut load is never rounded back up', () => {
  it('a generated plan lands a step below the uncut bar, and the note says that percentage', async () => {
    // Without the cut: 72% of 76 kg, a 55 kg bar. 5% off is 68.5%, a 52.5 kg bar before this rule
    // and the 50 kg step after it.
    mocks.signals = lifts()
    mocks.answer = stayAnswer()
    const row = rowOf(await generate(), 'p')
    expect(bar(72)).toBe(55)
    expect(bar(68.5)).toBe(52.5)
    expect(bar(row.pct)).toBe(50)
    expect(row.autoregNote).toBe('−9.1% load — RPE ran high while your 1RM slipped')
    // #5092: the two loads the cut is between go with it, and only with it.
    expect(row.loadCut).toEqual({ from: 72, to: row.pct })
    expect(rowOf(await generate(), 's')).not.toHaveProperty('loadCut')
  })

  it('a cut that did not show at all now shows one step down', () => {
    // 41 kg basis: 72% and 68.5% were both a 30 kg bar.
    expect(prescribedBar(41, 72, ['barbell'])).toBe(30)
    expect(prescribedBar(41, 68.5, ['barbell'])).toBe(30)
    expect(prescribedBar(41, roundCutDown(68.5, 41, ['barbell']), ['barbell'])).toBe(27.5)
    expect(restateCutNote(NOTE, 30, 27.5)).toBe('−8.3% load — RPE ran high while your 1RM slipped')
  })

  it('the plan reads at generation as it does on every later read: the lifts that were not cut follow the rounded primary', async () => {
    for (const [p, s, a] of [[75, 75, 60], [80, 79, 60], [72, 72, 45]]) {
      mocks.signals = lifts()
      mocks.answer = answer(p, s, a)
      const stored = await generate()
      expect(loads(read(structuredClone(stored)))).toEqual(loads(stored))
      // The main lift stays the heaviest, at the load it is shown with.
      for (const id of ['s', 'a']) expect(rowOf(stored, id).pct).toBeLessThanOrEqual(rowOf(stored, 'p').pct)
    }
  })

  it('a main lift the check-in holds is not lowered a second time', async () => {
    mocks.signals = lifts({ ...CUT, ...preference({ checkinHold: { weekStart: '2026-11-23', barKg: 50 } }) })
    mocks.answer = answer(72, 70, 60)
    const row = rowOf(await generate(), 'p')
    expect(bar(row.pct)).toBe(50)
  })

  it('a one-shot lighter step is one step under the rounded cut', async () => {
    const oneShot = { loadStep: 'lighter', setsDelta: null, setAt: new Date('2026-11-24T00:00:00Z') }
    mocks.signals = lifts({ ...CUT, ...preference({ oneShot }) })
    mocks.answer = stayAnswer()
    const row = rowOf(await generate(), 'p')
    expect(bar(row.pct)).toBe(47.5) // 50 kg after the cut, one step lighter
    // The note is the cut's own share: against the same step without the cut (52.5 kg).
    expect(row.autoregNote).toBe('−9.5% load — RPE ran high while your 1RM slipped')
  })

  it('a cut that lands on the held bar leaves the other lifts at the load the hold gives, not above it', async () => {
    // 70% cut to 66.5% is a 52.5 kg bar, held at 47.5 kg as 61%. Rounded first, the cut is already on
    // 47.5 kg at 62.5%, and the lifts that were not cut would follow that higher figure.
    mocks.signals = lifts({ ...CUT, ...preference({ checkinHold: { weekStart: '2026-11-23', barKg: 47.5 } }) })
    for (const pct of [68.5, 70, 72]) {
      mocks.answer = answer(pct, pct, pct)
      const plan = read(await generate())
      expect(bar(rowOf(plan, 'p').pct)).toBe(47.5)
      expect(rowOf(plan, 'p').pct).toBe(61)
      expect(rowOf(plan, 's').pct).toBeLessThanOrEqual(61)
      // The held bar is the same with or without the cut, so there is no cut to report.
      expect(rowOf(plan, 'p').autoregNote).toBeUndefined()
      expect(rowOf(plan, 'p')).not.toHaveProperty('loadCut')
    }
  })

  it('a cut main lift already under the smallest bar does not pull the others down with it', async () => {
    primaryBasis = 7
    mocks.signals = lifts()
    mocks.answer = answer(70, 70, 60)
    const plan = await generate()
    expect(prescribedBar(7, rowOf(plan, 'p').pct, ['barbell'])).toBe(5)
    expect(rowOf(plan, 'p').pct).toBeGreaterThan(60)
    expect(rowOf(plan, 's').pct).toBeGreaterThan(60)
  })

  it('a restate starts from the rounded load the generator made', async () => {
    mocks.signals = lifts({ ...CUT, ...preference({ repRange: { min: 8, max: 10 } }) })
    mocks.answer = stayAnswer()
    const row = rowOf(await generate(), 'p')
    const without = restatePlanRow(row, null, {
      trainingGoal: 'strength', phase: 'accumulation', role: 'primary', bodyweight: false,
      basisKg: BASIS, equipment: ['barbell'], budgetHeldRest: false,
    })
    expect(bar(without.pct)).toBe(50)
  })

  it('goes down at most one plate step from what the cut showed, and once only', () => {
    for (const equipment of [['barbell'], ['dumbbell'], ['machine']]) {
      const step = equipment[0] === 'barbell' ? 2.5 : 1.25
      for (let basis = 12; basis <= 240; basis += 0.5) {
        for (let pct = 45; pct <= 92; pct += 0.5) {
          const rounded = roundCutDown(pct, basis, equipment)
          const shown = prescribedBar(basis, pct, equipment)!
          const after = prescribedBar(basis, rounded, equipment)!
          expect(after).toBeLessThanOrEqual(shown)
          expect(shown - after).toBeLessThanOrEqual(step + 1e-9)
          expect(roundCutDown(rounded, basis, equipment)).toBe(rounded)
        }
      }
    }
  })

  it('a 5% cut always shows, in kg and in the pounds the phone rounds from it', () => {
    for (const equipment of [['barbell'], ['dumbbell']]) {
      for (let basis = 12; basis <= 200; basis += 3.5) {
        const before = prescribedBar(basis, 72, equipment)!
        const after = prescribedBar(basis, roundCutDown(68.5, basis, equipment), equipment)!
        if (before <= 5) continue
        expect(after).toBeLessThan(before)
        expect(plannedLoad(after, 'lb').value).toBeLessThan(plannedLoad(before, 'lb').value)
      }
    }
  })

  it('says nothing when there is no cut to show', () => {
    // At the smallest bar, and where a later rule put the load back.
    expect(restateCutNote(NOTE, 5, 5)).toBeUndefined()
    expect(restateCutNote(NOTE, 50, 52.5)).toBeUndefined()
  })

  it('with no strength basis, leaves the load as it is', () => {
    expect(roundCutDown(68.5, null, [])).toBe(68.5)
  })
})
