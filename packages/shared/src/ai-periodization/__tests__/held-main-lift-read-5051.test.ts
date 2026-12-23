/**
 * #5051: with the main lift held by the weekly check-in, the generated plan, the stored plan and a read
 * of it are the same, and the lifts it capped get their own load back once the hold is gone.
 * The model is mocked (0 real calls). Made-up lifts and numbers.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AiPrescription, PeriodizationPhase, PrescriptionStatus } from '@trainingai/shared/types/ai-periodization'
import type { PrescriptionSignals } from '../signals'
import type { WorkoutRepository } from '@/lib/data/repository'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { prescribedBar } from '@trainingai/shared/workout/load-rounding'
import { programMoveMark } from '../program-phase'
import { normalizeStoredPrescription } from '../reconcile-prescription'
import { capHeldFollowers, holdStoredPrescription, rewriteHeldRow, type CheckinHoldRecord } from '../checkin-plan-hold'
import { restatePlan } from '../lift-preference-restate'
import { planRowNote } from '../plan-note'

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
const preference = (over: object) => ({
  liftPreference: { preference: { repRange: null, restSec: null, oneShot: null, ...over }, basisKg: BASIS },
}) as Partial<Ex>

describe('#5051 — a held main lift reads the same at generation and later', () => {
  const held = { checkinHold: { weekStart: '2026-11-23', barKg: 45 } }
  async function planned() {
    mocks.signals = lifts(preference(held))
    mocks.answer = answer(72, 70, 66)
    const h = program('ai_dynamic')
    const generated = ok(await h.run()).prescription
    return { generated, stored: h.db.get('push')!.prescription! }
  }

  it('gives one plan: generated, stored and read', async () => {
    const { generated, stored } = await planned()
    expect(bar(rowOf(stored, 'p').pct)).toBe(45)
    expect(loads(generated)).toEqual(loads(stored))
    expect(loads(read(structuredClone(stored)))).toEqual(loads(stored))
    for (const id of ['s', 'a']) expect(rowOf(stored, id).pct).toBe(rowOf(stored, 'p').pct)
  })

  it('leaves the stored plan alone while the hold stands', async () => {
    const { stored } = await planned()
    const ctx = { preference: { repRange: null, restSec: null, oneShot: null, ...held }, basisKg: BASIS, equipment: ['barbell'], bodyweight: false }
    expect(holdStoredPrescription(stored, '2026-11-23', ex => (ex.sessionExerciseId === 'p' ? ctx : undefined))).toBe(stored)
  })

  it('gives the capped lifts their own load back once the hold is gone', async () => {
    const { stored } = await planned()
    mocks.signals = lifts({})
    const h = program('ai_dynamic')
    ok(await h.run())
    const unheld = h.db.get('push')!.prescription!
    const undone = holdStoredPrescription(stored, '2026-11-23', () => undefined)
    expect(loads(undone)).toEqual(loads(unheld))
    expect(undone.checkinHold).toBeUndefined()
  })

  it('keeps the load a follower has of its own when only its own hold goes', () => {
    const stored = {
      exercises: [{ sessionExerciseId: 'p', pct: 57.5 }, { sessionExerciseId: 's', pct: 57.5 }],
      checkinHold: {
        weekStart: '2026-11-23',
        rows: { p: { pct: 72, heldPct: 57.5 }, s: { pct: 70, heldPct: 65 } },
        capped: { s: { pct: 65, heldPct: 57.5, by: 'p' } },
      },
    } as unknown as AiPrescription
    const ctx = { preference: { repRange: null, restSec: null, oneShot: null, ...held }, basisKg: BASIS, equipment: ['barbell'], bodyweight: false }
    const second = holdStoredPrescription(stored, '2026-11-23', ex => (ex.sessionExerciseId === 'p' ? ctx : undefined))
    expect(loads(second)).toEqual([['p', 57.5], ['s', 57.5]])
    expect(loads(holdStoredPrescription(second, '2026-11-30', () => undefined))).toEqual([['p', 72], ['s', 70]])
  })

  it('lets a follower go when the other main lift is heavier than the one that capped it', () => {
    const rows = [
      { session_exercise_id: 'x', pct: 64 }, { session_exercise_id: 'y', pct: 63 }, { session_exercise_id: 'z', pct: 73 },
    ]
    const record: CheckinHoldRecord = { weekStart: '2026-11-23', rows: { x: { pct: 75, heldPct: 64 } } }
    capHeldFollowers(rows, record, id => (id === 'z' ? 'secondary' : 'primary'), () => undefined)
    expect(record.capped).toEqual({ z: { pct: 73, heldPct: 64, by: 'x', anchors: ['y'] } })
    const plan = (y: number) => ({
      exercises: rows.map(r => ({ sessionExerciseId: r.session_exercise_id, pct: r.session_exercise_id === 'y' ? y : r.pct })), checkinHold: record,
    }) as unknown as AiPrescription
    const ctx = { preference: { repRange: null, restSec: null, oneShot: null, checkinHold: { weekStart: '2026-11-23', barKg: 50 } }, basisKg: BASIS, equipment: ['barbell'], bodyweight: false }
    const served = (y: number) => holdStoredPrescription(plan(y), '2026-11-23', ex => (ex.sessionExerciseId === 'x' ? ctx : undefined))
    expect(rowOf(served(63), 'z').pct).toBe(64)
    expect(rowOf(served(77.5), 'z').pct).toBe(73)
    expect(served(77.5).checkinHold?.capped).toBeUndefined()
  })

  it('keeps the followers\u2019 record when a restate leaves no held row', () => {
    const stored = {
      phase: 'accumulation',
      exercises: [{ sessionExerciseId: 'p', sets: 3, reps: 6, pct: 57.5, restSec: 150 }, { sessionExerciseId: 's', sets: 3, reps: 8, pct: 57.5, restSec: 150 }],
      checkinHold: { weekStart: '2026-11-23', rows: { p: { pct: 72, heldPct: 57.5 } }, capped: { s: { pct: 70, heldPct: 57.5, by: 'p' } } },
    } as unknown as AiPrescription
    // A much higher rep range takes the main lift under its held load, so it needs no hold.
    const restated = restatePlan(
      { slots: [{ programSessionId: 'push', sessionExerciseId: 'p', role: 'primary' }], trainingGoal: 'strength', bodyweight: false, basisKg: BASIS, equipment: ['barbell'] },
      { programSessionId: 'push', phase: 'accumulation', prescription: stored },
      { repRange: { min: 20, max: 23 }, restSec: null, oneShot: null },
    )
    expect(rowOf(restated, 'p').pct).toBeLessThan(57.5)
    expect(restated.checkinHold).toEqual({ weekStart: '2026-11-23', rows: {}, capped: stored.checkinHold!.capped })
    const later = holdStoredPrescription(restated, '2026-11-30', () => undefined)
    expect(rowOf(later, 's').pct).toBe(70)
    expect(later.checkinHold).toBeUndefined()
  })

  it('keeps a capped row\u2019s record while a deload has it cut', () => {
    const stored = {
      exercises: [{ sessionExerciseId: 'p', pct: 57.5 }, { sessionExerciseId: 's', pct: 40, deloaded: true }],
      checkinHold: { weekStart: '2026-11-23', rows: { p: { pct: 72, heldPct: 57.5 } }, capped: { s: { pct: 70, heldPct: 57.5, by: 'p' } } },
    } as unknown as AiPrescription
    expect(holdStoredPrescription(stored, '2026-11-30', () => undefined).checkinHold?.capped).toEqual(stored.checkinHold!.capped)
  })

  it('a no-model rewrite of a capped row runs on its own load, under the same ceiling', () => {
    const record = { weekStart: '2026-11-23', rows: { p: { pct: 72, heldPct: 57.5 } }, capped: { s: { pct: 70, heldPct: 57.5, by: 'p' } } }
    const row = { sessionExerciseId: 's', pct: 57.5 }
    expect(rewriteHeldRow(row, record, r => r).row).toBe(row)
    expect(rewriteHeldRow(row, record, r => ({ ...r, pct: r.pct - 2.5 })))
      .toEqual({ row, held: undefined, capped: { pct: 67.5, heldPct: 57.5, by: 'p' } })
    expect(rewriteHeldRow(row, record, r => ({ ...r, pct: 50 }))).toEqual({ row: { sessionExerciseId: 's', pct: 50 }, held: undefined })
  })
})

describe('#5101 — what the plan says about a weight something else moved', () => {
  const noteOf = (p: AiPrescription) => planRowNote(rowOf(p, 'p'), p.checkinHold).note
  const planned = async (over: object = {}, model = 80) => {
    mocks.signals = lifts({ ...CUT, ...over })
    mocks.answer = answer(model, 70, 66)
    const h = program('ai_dynamic')
    ok(await h.run())
    return h.db.get('push')!.prescription!
  }
  const ctx = (barKg: number) => ({
    preference: { repRange: null, restSec: null, oneShot: null, checkinHold: { weekStart: '2026-11-23', barKg } },
    basisKg: BASIS, equipment: ['barbell'], bodyweight: false,
  })

  it('says it is held while the hold stands, and the plan note again after it', async () => {
    const plan = await planned()
    const own = noteOf(plan)!
    expect(own).toMatch(/^−[\d.]+% load/)
    const held = holdStoredPrescription(plan, '2026-11-23', ex => (ex.sessionExerciseId === 'p' ? ctx(45) : undefined))
    expect(noteOf(held)).toBe('Held, last session felt heavy')
    expect(noteOf(holdStoredPrescription(held, '2026-11-30', () => undefined))).toBe(own)
  })

  it('says a rep range changed since moved the weight', async () => {
    const plan = await planned()
    const restated = restatePlan(
      { slots: [{ programSessionId: 'push', sessionExerciseId: 'p', role: 'primary' }], trainingGoal: 'strength', bodyweight: false, basisKg: BASIS, equipment: ['barbell'] },
      { programSessionId: 'push', phase: 'accumulation', prescription: plan },
      { repRange: { min: 12, max: 15 }, restSec: null, oneShot: null },
    )
    expect(noteOf(restated)).toBe('Lighter, as you asked')
  })

  it('a cut from a held bar keeps the two loads it is between, for a lift in pounds', async () => {
    // The last bar (60 kg) is under the uncut load and over the cut one, so the hold moves nothing.
    const plan = await planned(preference({ checkinHold: { weekStart: '2026-11-23', barKg: 60 } }))
    const row = rowOf(plan, 'p')
    expect(row.autoregNote).toMatch(/^−[\d.]+% load/)
    expect(row.loadCut!.to).toBe(row.pct)
    expect(bar(row.loadCut!.from)).toBe(60)
  })
})
