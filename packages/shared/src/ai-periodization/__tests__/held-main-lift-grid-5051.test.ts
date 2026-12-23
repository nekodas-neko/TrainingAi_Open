/**
 * #5051: a grid of generated plans with the main lift held by the weekly check-in. What is stored is what a
 * read shows, and no load is lower or higher than the lift's own once the hold is gone. Loads are compared
 * as bars, which is what a person sees. The model is mocked (0 real calls). Made-up lifts and numbers.
 */
import { describe, it, expect, vi } from 'vitest'
import type { AiPrescription, PeriodizationPhase, PrescriptionStatus } from '@trainingai/shared/types/ai-periodization'
import type { PrescriptionSignals } from '../signals'
import type { WorkoutRepository } from '@/lib/data/repository'
import { holdClockAtMiddayOf } from '@/lib/__tests__/helpers/hold-clock'
import { dateStrMidnightInTz, shiftDateStr } from '@trainingai/shared/date-utils'
import { prescribedBar } from '@trainingai/shared/workout/load-rounding'
import { programMoveMark } from '../program-phase'
import { normalizeStoredPrescription } from '../reconcile-prescription'
import { holdStoredPrescription, type HoldRowCtx } from '../checkin-plan-hold'
import { restatePlan } from '../lift-preference-restate'
import type { LiftPreference } from '../lift-preference'

const mocks = vi.hoisted(() => ({ signals: null as unknown, answer: null as unknown }))
vi.mock('../signals', async importOriginal => ({
  ...(await importOriginal<typeof import('../signals')>()),
  aggregateSignals: async () => structuredClone(mocks.signals),
}))
vi.mock('ai', async importOriginal => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateObject: async () => {
    if (!mocks.answer) throw new Error('model unavailable (test)')
    return { object: structuredClone(mocks.answer) }
  },
}))
vi.mock('@/lib/ai/instrument', () => ({
  loggedGenerateObject: async (_meta: unknown, run: (s: undefined, settings: object) => Promise<unknown>) => run(undefined, {}),
}))
const { generatePrescriptionForSession } = await import('../generate-prescription')

const TZ = 'Australia/Brisbane'
const TODAY = '2026-11-25' // Wednesday
const WEEK = '2026-11-23'
const LATER = '2026-11-30'
holdClockAtMiddayOf(TODAY, TZ)

const IDS = ['p', 's', 'a'] as const
type Id = (typeof IDS)[number]
const ROLE: Record<Id, string> = { p: 'primary', s: 'secondary', a: 'accessory' }
const GEAR: Record<Id, string[]> = { p: ['barbell'], s: ['cable'], a: ['cable'] }
const roles = new Map(IDS.map(id => [id as string, ROLE[id]]))

interface Scenario {
  basis: number
  pct: Record<Id, number>
  held: Partial<Record<Id, number>> // the bar each held lift is held to
  cut: boolean
}

const pref = (barKg: number | null): LiftPreference =>
  ({ repRange: null, restSec: null, oneShot: null, ...(barKg != null && { checkinHold: { weekStart: WEEK, barKg } }) })

function signals(sc: Scenario, held: Scenario['held']): PrescriptionSignals {
  const exercises = IDS.map(id => ({
    sessionExerciseId: id, name: `Lift ${id}`, role: ROLE[id], muscleGroups: [id], muscleAssignments: [{ muscle: id, role: 'main' }],
    baseline1rm: sc.basis, current1rm: sc.basis, latest1rm: sc.basis, exerciseType: null, rm1ChangeKg: 0,
    avgSetDurationSec: 45, timeProfile: null, equipment: GEAR[id], transitionSec: 240, plateau: false, repCompletionRate: null,
    rm1Trend: id === 'p' && sc.cut ? 'down' : 'flat', rpeDelta: id === 'p' && sc.cut ? 2 : null,
    baseSets: [0, 1, 2].map(() => ({ pct: sc.pct[id], reps: 6, restSec: 150 })),
    ...(held[id] != null && { liftPreference: { preference: pref(held[id]!), basisKg: sc.basis } }),
  }))
  return {
    trainingGoal: 'strength', autoApplyPrescriptions: false, effectiveTimeBudgetMin: 90, exercises,
    phase: 'accumulation', sessionsInPhase: 2, hoursSinceLastSession: 48, consecutiveSessionDaysOfThisType: 0,
    soreMusclesInSession: [], recentlyTrainedMusclesInSession: [], soreMusclesOutOfSession: [],
    sorenessLogDate: 'none', activeInjuredMusclesInSession: [], morningCheckin: null, rpeTrend: null,
    repCompletionRate: null, weeklyTargets: {}, weeklyLogged: {}, volumeBudgetPerMuscleGroup: {}, acwr: null,
    sleepTrend: null, hrvTrend: null, spo2Trend: null, illness: null, externalReadiness: null,
    confidenceTier: 1, confidence: 0.9, confidenceReasons: ['Test reason'], selfReportedSick: false, sleepScoreTrend: null,
    tempZ: null, trainingLoadOts: null, trainingLoadHigh: null, resilienceLevel: null,
  } as unknown as PrescriptionSignals
}

const answer = (sc: Scenario) => ({
  phase: 'accumulation', phase_action: 'stay', deload: false, confidence: 0.95, reasoning: 'Model plan.',
  exercises: IDS.map(id => ({ session_exercise_id: id, name: `Lift ${id}`, sets: 3, reps: 6, pct: sc.pct[id], rest_sec: 120 })),
})

let users = 0
async function generate(sc: Scenario, held: Scenario['held'], model: boolean): Promise<AiPrescription> {
  mocks.signals = signals(sc, held)
  mocks.answer = model ? answer(sc) : null
  const start = dateStrMidnightInTz(shiftDateStr(WEEK, -14), TZ)
  let stored: AiPrescription | null = null
  const row = {
    programSessionId: 'push', phase: 'accumulation' as PeriodizationPhase, phaseStartedAt: start, sessionsInPhase: 2,
    baselineComplete: true, pendingTransition: programMoveMark('accumulation'), prescription: null,
    prescriptionStatus: 'consumed' as PrescriptionStatus, prescriptionExpiresAt: null, prescriptionGeneratedAt: null,
    preEmergencyDeloadPhase: null,
  }
  const known: Record<string, unknown> = {
    getActiveProgramWithStructureStamp: async () => ({
      program: { id: 'prog', phaseMode: 'ai_dynamic', trainingGoal: 'strength', sessions: [{ id: 'push', timeBudgetMinutes: 90, exercises: [] }] },
      structure: 'stamp',
    }),
    getCheckinSessionBudgetMin: async () => null,
    ensureSessionPeriodization: async () => ({ ...row }),
    getSessionPeriodization: async () => ({ ...row }),
    listSessionPeriodizationForProgram: async () => [{ ...row }],
    listProgramCompletions: async () => [],
    listModelPhaseAnswers: async () => [],
    listUnfinishedLoggedSessions: async () => [],
    setProgramPhase: async () => true,
    advanceProgramPhase: async () => null,
    listPersonalRecords: async () => new Map(IDS.map(id => [`Lift ${id}`, sc.basis])),
    getLastRealOneRmBatch: async () => new Map(),
    getExerciseEstimates: async () => [],
    storePrescription: async (_u: string, _id: string, p: AiPrescription) => { stored = p; return true },
  }
  const repo = new Proxy({}, { get: (_t, prop: string) => known[prop] ?? (async () => undefined) }) as WorkoutRepository
  const r = await generatePrescriptionForSession(`u-grid-${++users}`, 'push', repo, TZ)
  if (!r.ok) throw new Error(r.error)
  return stored!
}

const read = (p: AiPrescription) => normalizeStoredPrescription(p, 'accumulation', roles)
const ctx = (sc: Scenario, held: Scenario['held']) => (ex: { sessionExerciseId: string }): HoldRowCtx | undefined => {
  const id = ex.sessionExerciseId as Id
  return held[id] == null ? undefined : { preference: pref(held[id]!), basisKg: sc.basis, equipment: GEAR[id], bodyweight: false }
}
/** The plan as served that week with those lifts held. */
const serve = (p: AiPrescription, sc: Scenario, week: string, held: Scenario['held'] = {}) =>
  read(holdStoredPrescription(structuredClone(p), week, ctx(sc, held)))
const bars = (sc: Scenario, p: AiPrescription) => p.exercises.map(e => [e.sessionExerciseId, prescribedBar(sc.basis, e.pct, GEAR[e.sessionExerciseId as Id])])
const loads = (p: AiPrescription) => p.exercises.map(e => [e.sessionExerciseId, e.pct])

const restate = (sc: Scenario, p: AiPrescription, id: Id, change: Partial<LiftPreference>) => restatePlan(
  { slots: [{ programSessionId: 'push', sessionExerciseId: id, role: ROLE[id] }], trainingGoal: 'strength', bodyweight: false, basisKg: sc.basis, equipment: GEAR[id] },
  { programSessionId: 'push', phase: 'accumulation', prescription: structuredClone(p) },
  { repRange: null, restSec: null, oneShot: null, ...change },
)
const CHANGES: Partial<LiftPreference>[] = [
  { repRange: { min: 10, max: 13 } },
  { repRange: { min: 20, max: 23 } },
  { oneShot: { loadStep: 'lighter', setsDelta: null, setAt: new Date('2026-11-25T02:00:00Z') } },
]

/** Main lift held to a step or three under its plan; the secondary free, or held above or below the main. */
function scenarios(): Scenario[] {
  const out: Scenario[] = []
  for (const basis of [76, 97.5, 101, 137]) {
    for (const p of [72, 74, 76, 79, 82]) {
      for (const s of [64, 70, 80]) {
        for (const cut of [false, true]) {
          const bar = prescribedBar(basis, p, GEAR.p)!
          for (const down of [2.5, 7.5, 15]) {
            const base = { basis, pct: { p, s, a: 66 }, cut }
            out.push({ ...base, held: { p: bar - down } })
            if (down === 7.5) {
              out.push({ ...base, held: { p: bar - down, s: bar - 2.5 } })
              out.push({ ...base, held: { p: bar - down, s: bar - 15, a: bar - 10 } })
            }
          }
        }
      }
    }
  }
  return out
}

/** Every way the plan of one scenario goes wrong, as short lines. */
function faults(sc: Scenario, stored: AiPrescription, unheld: AiPrescription): string[] {
  const out: string[] = []
  const check = (what: string, got: unknown, want: unknown) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) out.push(`${what}: ${JSON.stringify(got)} not ${JSON.stringify(want)}`)
  }
  // What `main` serves once the hold is gone: each follower's own load, capped on read by the main lift as it
  // then stands. That is the unheld pct, or, where a cut had landed on the held bar, the lower one it keeps.
  const asMain = (plain: AiPrescription, served: AiPrescription): AiPrescription => {
    const mainPct = served.exercises[0].pct
    return read({ ...plain, exercises: plain.exercises.map((e, i) => (i === 0 ? { ...e, pct: mainPct } : e)) })
  }
  const ended = (what: string, served: AiPrescription, plain: AiPrescription) => {
    check(`${what}: main lift`, bars(sc, served)[0], bars(sc, read(plain))[0])
    check(what, bars(sc, served), bars(sc, asMain(plain, served)))
  }
  const own = bars(sc, read(unheld))
  check('stored is read', loads(read(structuredClone(stored))), loads(stored))
  check('served in the week is stored', loads(serve(stored, sc, WEEK, sc.held)), loads(stored))
  const ownById = new Map(own as [string, number][])
  for (const [id, b] of bars(sc, read(stored)) as [string, number][]) {
    if (b > ownById.get(id)!) out.push(`${id} held above its own ${ownById.get(id)}: ${b}`)
  }
  for (const e of stored.exercises) {
    if (e.pct > unheld.exercises.find(u => u.sessionExerciseId === e.sessionExerciseId)!.pct) out.push(`${e.sessionExerciseId} pct above the unheld plan`)
  }
  ended('undo', serve(stored, sc, WEEK), unheld)
  ended('later week', serve(stored, sc, LATER), unheld)
  const second = holdStoredPrescription(structuredClone(stored), WEEK, ctx(sc, { p: sc.held.p }))
  ended('second check-in, then later week', serve(second, sc, LATER), unheld)
  ended('second check-in, then undo', serve(second, sc, WEEK), unheld)
  for (const [i, change] of CHANGES.entries()) {
    for (const id of ['p', 's'] as const) {
      const after = restate(sc, stored, id, change)
      ended(`restate ${i} of ${id}, later week`, serve(after, sc, LATER), restate(sc, unheld, id, change))
    }
  }
  return out
}

describe('#5051 — a grid of plans under the main lift\u2019s hold', () => {
  it.each([['the model plan', true], ['the rules fallback', false]])('%s', async (_name, model) => {
    const bad: string[] = []
    const unheld = new Map<string, AiPrescription>()
    for (const sc of scenarios()) {
      const key = JSON.stringify([sc.basis, sc.pct, sc.cut])
      if (!unheld.has(key)) unheld.set(key, await generate(sc, {}, model))
      const found = faults(sc, await generate(sc, sc.held, model), unheld.get(key)!)
      if (found.length > 0) bad.push(`${JSON.stringify(sc)} ${found.join(' | ')}`)
    }
    expect({ count: bad.length, first: bad.slice(0, 4) }).toEqual({ count: 0, first: [] })
  }, 60_000)
})
