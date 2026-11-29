// #4128, review item 1: GENERATION writes `liftPreference.generated` (the row as it stood before the preference step)
// whenever a rep range moved the row, so a restate starts from what the generator made even for a plan that was
// generated with a range. Model mocked, 0 real requests; made-up lifts and numbers.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { AiPrescription } from '@trainingai/shared/types/ai-periodization'
import type { WorkoutRepository } from '@/lib/data/repository'
import type { LiftPreferenceRow, LiftPreference } from '../lift-preference'
import { SCENARIOS, SESSION_ID, fakeRepo, exercise, signals, type Scenario } from './fixtures/lift-preference-scenarios'
import { restatePlanRow } from '../lift-preference-restate'

const mocks = vi.hoisted(() => ({ signals: null as unknown, model: null as Record<string, unknown> | null, calls: 0 }))
vi.mock('../signals', async importOriginal => ({
  ...(await importOriginal<typeof import('../signals')>()),
  aggregateSignals: async () => mocks.signals,
}))
vi.mock('@/lib/ai/instrument', () => ({
  loggedGenerateObject: async () => {
    mocks.calls++
    if (!mocks.model) throw new Error('model unavailable (test)')
    return { object: structuredClone(mocks.model) }
  },
}))
const { generatePrescriptionForSession } = await import('../generate-prescription')

const TZ = 'Australia/Brisbane'
const NAMES = ['Lift p', 'Lift s', 'Lift a']
const RANGES = [
  { min: 3, max: 5 }, { min: 5, max: 8 }, { min: 6, max: 8 }, { min: 8, max: 10 },
  { min: 8, max: 12 }, { min: 10, max: 12 }, { min: 12, max: 15 }, { min: 15, max: 20 },
]
type Range = { min: number; max: number }
const rowFor = (r: Range | null): LiftPreferenceRow | undefined =>
  r ? { repMin: r.min, repMax: r.max, restSec: null, nextLoadStep: null, setsDelta: null, oneShotSetAt: null } : undefined
const prefFor = (r: Range | null): LiftPreference => ({ repRange: r, restSec: null, oneShot: null })
let n = 0

/** One generation of `sc`, lift 's' carrying `range`, stored by the plain store. Returns lift s's stored row. */
async function generateS(sc: Scenario, range: Range | null) {
  const stored: AiPrescription[] = []
  const rows = new Map<string, LiftPreferenceRow>()
  const r = rowFor(range)
  if (r) rows.set('Lift s', r)
  const program = {
    id: 'prog-1', createdAt: new Date(0), trainingGoal: 'strength', phaseMode: 'ai_dynamic',
    sessions: [{ id: SESSION_ID, timeBudgetMinutes: 90, exercises: NAMES.map(exerciseName => ({ exerciseName })) }],
  }
  const repo = fakeRepo(sc.phase, [], {
    getActiveProgramWithStructureStamp: async () => ({ program, structure: 'stamp' }),
    getActiveProgram: async () => program,
    listExercisePreferences: async (_u: string, names: string[]) => new Map(names.filter(x => rows.has(x)).map(x => [x, rows.get(x)!])),
    storePrescription: async (_u: string, _s: string, p: AiPrescription) => { stored.push(p); return true },
    // The checked store, answering as it does when no preference moved meanwhile: the plan is stored as generated.
    storePrescriptionForCurrentPreferences: async (_u: string, _s: string, p: AiPrescription) => { stored.push(p); return { stored: true, prescription: p } },
    listPersonalRecords: async () => new Map(),
    getLastRealOneRmBatch: async () => new Map(),
    getExerciseEstimates: async () => [],
    getLastExerciseLogsBatch: async () => new Map(),
  })
  const sig = structuredClone(sc.signals)
  // The real signals carry each lift's preference from the start read; the signals here are a fixture, so attach it.
  if (range) sig.exercises.find(e => e.sessionExerciseId === 's')!.liftPreference = { preference: prefFor(range), basisKg: 100 } as never
  mocks.signals = sig
  mocks.model = sc.model
  const res = await generatePrescriptionForSession(`user-4128-gen-${++n}`, SESSION_ID, repo as WorkoutRepository, TZ)
  expect(res.ok).toBe(true)
  lastPrimaryPct = stored[stored.length - 1].exercises.find(e => e.sessionExerciseId === 'p')!.pct
  return stored[stored.length - 1].exercises.find(e => e.sessionExerciseId === 's')!
}
let lastPrimaryPct = 0
/** What the read side does to a restated row (reconcile applies the stored role caps): no heavier than the primary. */
const underPrimary = <T extends { pct: number }>(row: T, primaryPct: number): T => ({ ...row, pct: Math.min(row.pct, primaryPct) })

const restateCtx = (bodyweight: boolean) => ({
  trainingGoal: 'strength', phase: 'accumulation', role: 'secondary', bodyweight, basisKg: 100, equipment: ['cable'], budgetHeldRest: false,
})

// The strength fixture with a heavy primary, so no anchor cap (which lowers a secondary to the primary's load, and a restate
// cannot know) touches lift s at any of the 8 ranges: the comparison is the restate's, not the cap's.
const BASE = SCENARIOS[0]
const withHeavyPrimary = (m: Record<string, unknown>, sRow: Record<string, unknown>) => ({
  ...m,
  exercises: (m.exercises as Record<string, unknown>[]).map(r => r.session_exercise_id === 'p' ? { ...r, pct: 95 } : r.session_exercise_id === 's' ? { ...r, ...sRow } : r),
})
const SC: Scenario = { ...BASE, model: withHeavyPrimary(BASE.model!, {}) }
// A light primary (60 %): the anchor cap binds on the secondary, which the model set to 8 @ 72.5.
const LIGHT: Scenario = { ...BASE, model: withHeavyPrimary(BASE.model!, {}) }
LIGHT.model = { ...LIGHT.model!, exercises: (LIGHT.model!.exercises as Record<string, unknown>[]).map(r => r.session_exercise_id === 'p' ? { ...r, pct: 60 } : r) }
// The same session with the secondary lift a bodyweight lift whose model row says 10 reps (a range of 12-15 lifts it to 12).
const BW: Scenario = {
  name: 'bodyweight secondary',
  phase: 'accumulation',
  signals: signals({
    trainingGoal: 'strength',
    exercises: [exercise('p', 'primary', 'quadriceps'), exercise('s', 'secondary', 'back', { exerciseType: 'bodyweight' }), exercise('a', 'accessory', 'biceps')],
  }),
  model: withHeavyPrimary(BASE.model!, { reps: 10, pct: 0 }),
}

describe('generation records what it made before the rep range (#4128)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-21T02:00:00Z'))
  })
  afterEach(() => { vi.useRealTimers() })

  it('a plan generated with a range the row had to move records the row as the generator made it', async () => {
    const free = await generateS(SC, null)
    const withRange = await generateS(SC, { min: 12, max: 15 })
    expect(withRange.reps).toBeGreaterThanOrEqual(12)
    expect(free.reps).toBe(8)
    expect(withRange.liftPreference?.generated).toEqual({ reps: free.reps, pct: free.pct })
  })

  it('generated with 15-20, then restated to 12-15, equals a fresh 12-15', async () => {
    const first = await generateS(SC, { min: 15, max: 20 })
    const restated = restatePlanRow(first, prefFor({ min: 12, max: 15 }), restateCtx(false))
    const fresh = await generateS(SC, { min: 12, max: 15 })
    expect(restated.reps).toBe(fresh.reps)
    expect(restated.pct).toBe(fresh.pct)
    expect(restated).toEqual(fresh)
  })

  it('generated with 12-15, then the range removed, returns what the generator makes with no range', async () => {
    const first = await generateS(SC, { min: 12, max: 15 })
    expect(restatePlanRow(first, null, restateCtx(false))).toEqual(await generateS(SC, null))
  })

  it('the bodyweight case: generated 12-15, then 8-10, then the range removed, returns the unranged reps', async () => {
    const free = await generateS(BW, null)
    // The model's 10 reps come out as 8 after the goal's own rules (made-up fixture); a range of 12-15 lifts the row to 12.
    expect(free.reps).toBe(8)
    const first = await generateS(BW, { min: 12, max: 15 })
    expect(first.reps).toBe(12)
    const second = restatePlanRow(first, prefFor({ min: 8, max: 10 }), restateCtx(true))
    const removed = restatePlanRow(second, null, restateCtx(true))
    expect(removed.reps).toBe(free.reps)
    expect(removed).toEqual(free)
  })

  it('the 8x8 ordered pairs, from plans generated with each range: A then B is a fresh B', async () => {
    let pairs = 0
    for (const a of RANGES) {
      const first = await generateS(SC, a)
      for (const b of RANGES) {
        expect(restatePlanRow(first, prefFor(b), restateCtx(false)), `${a.min}-${a.max} then ${b.min}-${b.max}`).toEqual(await generateS(SC, b))
        pairs++
      }
    }
    expect(pairs).toBe(64)
  })

  it('the same 8x8 pairs for the bodyweight lift, on its reps', async () => {
    // A bodyweight row's `pct` is not a load (the generator still computes one from the clamped reps, the restate keeps the
    // row's own, as on main), so the comparison is the reps, sets and rest, and the record's `generated.reps`.
    const shown = (e: { reps: number; sets: number; restSec: number }) => ({ reps: e.reps, sets: e.sets, restSec: e.restSec })
    for (const a of RANGES) {
      const first = await generateS(BW, a)
      for (const b of RANGES) {
        const restated = restatePlanRow(first, prefFor(b), restateCtx(true))
        const fresh = await generateS(BW, b)
        expect(shown(restated), `${a.min}-${a.max} then ${b.min}-${b.max}`).toEqual(shown(fresh))
        expect(restated.liftPreference?.generated?.reps, `${a.min}-${a.max} then ${b.min}-${b.max}`).toBe(fresh.liftPreference?.generated?.reps)
      }
    }
  })

  it('a light primary: the record is taken after the anchor cap, so removing the range stays under the primary', async () => {
    const free = await generateS(LIGHT, null)
    const first = await generateS(LIGHT, { min: 12, max: 15 })
    expect(first.liftPreference?.generated).toEqual({ reps: free.reps, pct: free.pct })
    expect(restatePlanRow(first, null, restateCtx(false))).toEqual(free)
  })

  it('a light primary, the 8x8 ordered pairs: A then B is a fresh B', async () => {
    // The primary's load is the same in every generation here (a range sits on lift s only).
    await generateS(LIGHT, null)
    const primaryPct = lastPrimaryPct
    for (const a of RANGES) {
      const first = await generateS(LIGHT, a)
      for (const b of RANGES) {
        expect(underPrimary(restatePlanRow(first, prefFor(b), restateCtx(false)), primaryPct), `${a.min}-${a.max} then ${b.min}-${b.max}`).toEqual(await generateS(LIGHT, b))
      }
    }
  })

  it('a range that clamps the row to its own bounds still leaves a record (3-5 on an 8-rep lift)', async () => {
    const row = await generateS(SC, { min: 3, max: 5 })
    expect(row.reps).toBe(5)
    expect(row.liftPreference).toEqual({ repRange: { min: 3, max: 5 }, generated: { reps: 8, pct: 72.5 } })
  })

  it('a plan generated with no range carries no record', async () => {
    expect(JSON.stringify(await generateS(SC, null))).not.toContain('generated')
  })
})
