/**
 * #5050: a lift lightened for soreness comes back through the checks a normal plan gets, never heavier
 * than the model's own numbers it used to come back with, and a sore main lift's fresh-day load follows a
 * later hold or restate. The model is mocked (0 real calls). Made-up lifts and numbers.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AiPrescription, PeriodizationPhase, PrescriptionStatus } from '@trainingai/shared/types/ai-periodization'
import type { PrescriptionSignals } from '../signals'
import type { WorkoutRepository } from '@/lib/data/repository'
import type { ProgramSession, Program } from '@trainingai/shared/types/program'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { prescribedBar } from '@trainingai/shared/workout/load-rounding'
import { programMoveMark } from '../program-phase'
import { normalizeStoredPrescription } from '../reconcile-prescription'
import { holdStoredPrescription, type HoldRowCtx } from '../checkin-plan-hold'
import { restatePlan } from '../lift-preference-restate'
import { reevaluateStoredPlanForToday } from '../reevaluate-for-today'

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
  mocks.answer = stayAnswer()
})

const WEEK = '2026-11-23'
const IDS = ['p', 's', 'a'] as const
const ROLE: Record<string, string> = { p: 'primary', s: 'secondary', a: 'accessory' }
const EQUIPMENT: Record<string, string[]> = { p: ['barbell'], s: ['cable'], a: ['cable'] }
const MUSCLE: Record<string, string> = { p: 'quadriceps', s: 'back', a: 'biceps' }
const pref = (over: object) => ({ repRange: null, restSec: null, oneShot: null, ...over })
const heldAt = (barKg: number) => pref({ checkinHold: { weekStart: WEEK, barKg } })
type Prefs = Record<string, ReturnType<typeof pref>>

const lifts = (sore: string[], over: Record<string, Partial<Ex>> = {}, prefs: Prefs = {}) => signals(
  { soreMusclesInSession: sore.map(id => MUSCLE[id]) },
  IDS.map(id => exercise(id, ROLE[id], MUSCLE[id], {
    ...over[id], ...(prefs[id] && { liftPreference: { preference: prefs[id], basisKg: BASIS } }),
  } as Partial<Ex>)))

const answer = (p: number, s: number, a: number) => {
  const out = stayAnswer()
  ;[p, s, a].forEach((pct, i) => { out.exercises[i].pct = pct })
  return out
}

async function generate(sig: PrescriptionSignals, model = stayAnswer()) {
  mocks.signals = sig
  mocks.answer = model
  const h = program('ai_dynamic')
  const r = await h.run()
  if (!r.ok) throw new Error(r.error)
  return h.db.get('push')!.prescription!
}

const programSession = {
  id: 'push', name: 'Push',
  exercises: IDS.map(id => ({ id, exerciseName: `Lift ${id}`, exerciseRole: ROLE[id], muscleGroups: [MUSCLE[id]] })),
} as unknown as ProgramSession

/** The next read with nothing sore any more: the consumption-day re-evaluation the workout screen runs. */
async function clear(plan: AiPrescription, prefs: Prefs = {}): Promise<AiPrescription> {
  const none = async () => []
  const repo = {
    getMoodLog: async () => null, getDayCheckin: async () => null, listInjuries: none,
    getRecentSessionsOfType: none, getOuraDailyDerived: none, getExerciseMuscleAssignments: async () => ({}),
  } as unknown as WorkoutRepository
  const out = await reevaluateStoredPlanForToday({
    repo, userId: 'u', tz: TZ, todayStr: '2026-11-25',
    program: { trainingGoal: 'strength' } as Program, programSession,
    state: { phase: 'accumulation', prescription: plan, prescriptionStatus: 'auto_applied', prescriptionExpiresAt: null, sessionsInPhase: 2 } as never,
    prescription: structuredClone(plan), programDeload: null, underWay: false,
    liftPreferences: new Map(Object.entries(prefs).map(([id, p]) => [`Lift ${id}`, p])),
    libByName: new Map(IDS.map(id => [`lift ${id}`, { equipment: EQUIPMENT[id] } as never])),
    lastRealOneRm: new Map(), estimateMap: new Map(), prMap: new Map(IDS.map(id => [`Lift ${id}`, BASIS])),
  })
  if (out.kind !== 'reevaluated') throw new Error(out.kind)
  return out.prescription
}

/** The plan as it was stored before this change: no fresh-day record. */
const unrecorded = (plan: AiPrescription): AiPrescription => ({ ...plan, exercises: plan.exercises.map(({ freshDay: _, ...e }) => e) })
const rowOf = (p: AiPrescription, id: string) => p.exercises.find(e => e.sessionExerciseId === id)!
const barOf = (p: AiPrescription, id: string) => prescribedBar(BASIS, rowOf(p, id).pct, EQUIPMENT[id])!
const CUT = { rpeDelta: 2, rm1Trend: 'down' as const }

describe('#5050 — a lift comes back checked when its soreness clears', () => {
  it('takes the cut for recent effort it would have had on a fresh day', async () => {
    const model = answer(75, 78, 66)
    const fresh = await generate(lifts([], { s: CUT }), structuredClone(model))
    const sore = await generate(lifts(['s'], { s: CUT }), model)
    expect(rowOf(sore, 's').deloaded).toBe(true)
    const back = await clear(sore)
    expect(rowOf(back, 's').pct).toBe(rowOf(fresh, 's').pct)
    expect(barOf(back, 's')).toBeLessThan(barOf(await clear(unrecorded(sore)), 's'))
  })

  it('takes "lighter next time" and the held bar as they stand', async () => {
    const lighter = pref({ oneShot: { loadStep: 'lighter', setsDelta: null, setAt: new Date('2026-11-24T00:00:00Z') } })
    const sore = await generate(lifts(['s'], {}, { s: lighter }), answer(72, 78, 66))
    const back = await clear(sore, { s: lighter })
    expect(barOf(back, 's')).toBeLessThan(barOf(await clear(unrecorded(sore), { s: lighter }), 's'))
    expect(rowOf(back, 's').liftPreference?.loadStep).toBe('lighter')

    const held = await clear(sore, { s: heldAt(35) })
    expect(barOf(held, 's')).toBeLessThanOrEqual(35)
    expect(held.checkinHold!.rows.s.heldPct).toBe(rowOf(held, 's').pct)
  })

  it('is never heavier and never has more sets than it used to come back with', async () => {
    let seed = 7
    const rand = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
    const maybe = <T,>(v: T) => (rand(3) === 0 ? v : undefined)
    let lighterSomewhere = 0
    let compared = 0
    for (let i = 0; i < 250; i++) {
      const sore = [IDS[rand(3)]]
      const over = Object.fromEntries(IDS.map(id => [id, {
        rpeDelta: [null, -2.5, -1.5, 1.5, 2.5][rand(5)], rm1Trend: (['up', 'flat', 'down'] as const)[rand(3)],
        repCompletionRate: [null, 0.6, 0.9, 1][rand(4)],
      }]))
      const prefs: Prefs = {}
      for (const id of IDS) {
        const range = maybe({ min: 3 + rand(12), max: 0 })
        if (range) range.max = range.min + rand(5)
        const step = maybe((['lighter', 'heavier'] as const)[rand(2)])
        const setsDelta = maybe(([-1, 1] as const)[rand(2)])
        if (range || step || setsDelta) {
          prefs[id] = pref({
            repRange: range ?? null,
            oneShot: step || setsDelta ? { loadStep: step ?? null, setsDelta: setsDelta ?? null, setAt: new Date('2026-11-24T00:00:00Z') } : null,
          })
        }
        if (rand(5) === 0) prefs[id] = { ...(prefs[id] ?? pref({})), ...heldAt(25 + rand(40)) }
      }
      const model = answer(55 + rand(36), 55 + rand(36), 40 + rand(46))
      model.exercises.forEach(e => { e.reps = 3 + rand(12); e.sets = 2 + rand(4) })
      const plan = await generate(lifts(sore, over, prefs), model)
      if (!plan.exercises.some(e => e.deloaded) || plan.deload) continue
      // Sometimes a hold saved after the plan was made, or the generation's one undone.
      const now: Prefs = { ...prefs }
      for (const id of IDS) if (rand(6) === 0) now[id] = rand(2) ? heldAt(20 + rand(45)) : pref({})
      const after = await clear(plan, now)
      const before = await clear(unrecorded(plan), now)
      for (const id of IDS) {
        compared++
        const where = `case ${i}, lift ${id}`
        expect(barOf(after, id), where).toBeLessThanOrEqual(barOf(before, id))
        expect(rowOf(after, id).sets, where).toBeLessThanOrEqual(rowOf(before, id).sets)
        if (barOf(after, id) < barOf(before, id)) lighterSomewhere++
      }
    }
    expect(compared).toBeGreaterThan(500)
    expect(lighterSomewhere).toBeGreaterThan(20)
  }, 60_000)
})

describe('#5050 — the other lifts follow a sore main lift down', () => {
  const ctx = (barKg: number): HoldRowCtx => ({ preference: heldAt(barKg), basisKg: BASIS, equipment: ['barbell'], bodyweight: false })
  const read = (p: AiPrescription) => normalizeStoredPrescription(p, 'accumulation', new Map(Object.entries(ROLE)))

  it('under a hold saved after the sore day, and gets them back when it goes', async () => {
    const plan = await generate(lifts(['p']), answer(72, 72, 66))
    const own = rowOf(plan, 'p').soreFromPct!
    const held = holdStoredPrescription(plan, WEEK, ex => (ex.sessionExerciseId === 'p' ? ctx(45) : undefined), id => ROLE[id])
    const at = rowOf(held, 'p').soreFromPct!
    expect(prescribedBar(BASIS, at, ['barbell'])).toBe(45)
    expect(at).toBeLessThan(own)
    for (const id of ['s', 'a']) expect(rowOf(read(held), id).pct).toBe(at)
    expect(holdStoredPrescription(held, WEEK, ex => (ex.sessionExerciseId === 'p' ? ctx(45) : undefined), id => ROLE[id])).toBe(held)
    const undone = holdStoredPrescription(held, WEEK, () => undefined, id => ROLE[id])
    expect(rowOf(undone, 'p').soreFromPct).toBe(own)
    expect(undone.checkinHold).toBeUndefined()
    for (const id of ['s', 'a']) expect(rowOf(undone, id).pct).toBe(rowOf(plan, id).pct)
  })

  it('under a rep range the Coach sets on it after the sore day', async () => {
    const plan = await generate(lifts(['p']), answer(72, 72, 66))
    const restated = restatePlan(
      { slots: [{ programSessionId: 'push', sessionExerciseId: 'p', role: 'primary' }], trainingGoal: 'strength', bodyweight: false, basisKg: BASIS, equipment: ['barbell'] },
      { programSessionId: 'push', phase: 'accumulation', prescription: plan },
      { repRange: { min: 12, max: 15 }, restSec: null, oneShot: null },
    )
    expect(rowOf(restated, 'p').soreFromPct!).toBeLessThan(rowOf(plan, 'p').soreFromPct!)
    expect(rowOf(read(restated), 's').pct).toBe(rowOf(restated, 'p').soreFromPct)
    expect(rowOf(restated, 'p').pct).toBe(rowOf(plan, 'p').pct)
    expect(rowOf(await clear(restated), 'p').pct).toBe(rowOf(restated, 'p').freshDay!.pct)
  })
})
