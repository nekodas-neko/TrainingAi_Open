/**
 * The differential for "a stored plan keeps up with what happened after it was made" (#4128, #4007, #4137): generated
 * plans and re-fits, with the model mocked (0 real requests), over made-up lifts and numbers, with NO race and no soreness
 * record. Every case is one line of JSON: a plan the generator stored, or the plan a re-fit of it to a duration preset stored.
 *
 *   DIFF_DUMP=/tmp/branch.jsonl npx vitest run packages/shared/src/ai-periodization/__tests__/stored-plan-differential-4128.test.ts
 *
 * Run the same file in a `main` worktree (it imports only what `main` has) and compare the two dumps:
 *
 *   node scripts/compare-differential-dumps.mjs /tmp/main.jsonl /tmp/branch.jsonl
 *
 * Expected: every case without a rep range (and every program that is not the AI plan) is byte-identical to `main`. A plan
 * generated with a rep range on the AI plan carries `liftPreference.generated` (#4128) and nothing else is different.
 * The committed run checks the second half itself; the first needs `main`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { appendFileSync, writeFileSync } from 'node:fs'
import type { AiPrescription } from '@trainingai/shared/types/ai-periodization'
import type { WorkoutRepository } from '@/lib/data/repository'
import type { LiftPreferenceRow } from '../lift-preference'
import { SCENARIOS, SESSION_ID, fakeRepo } from './fixtures/lift-preference-scenarios'
import { preferencesFromRows } from '../lift-preference-read'
import { startOfWeekInTz } from '@trainingai/shared/date-utils'

const mocks = vi.hoisted(() => ({ signals: null as unknown, model: null as Record<string, unknown> | null, calls: 0 }))
vi.mock('../signals', async importOriginal => ({
  ...(await importOriginal<typeof import('../signals')>()),
  aggregateSignals: async () => structuredClone(mocks.signals),
}))
vi.mock('@/lib/ai/instrument', () => ({
  loggedGenerateObject: async () => {
    mocks.calls++
    if (!mocks.model) throw new Error('model unavailable (test)')
    return { object: structuredClone(mocks.model) }
  },
}))
const { generatePrescriptionForSession } = await import('../generate-prescription')
const { refitPrescriptionToBudget } = await import('../refit-prescription')

const TZ = 'Australia/Brisbane'
const NAMES = ['Lift p', 'Lift s', 'Lift a']
const PRESETS = [undefined, 'short', 'standard', 'long'] as const
const KINDS = ['ai_dynamic', 'automatic'] as const
const ROW = { restSec: null, nextLoadStep: null, setsDelta: null, oneShotSetAt: null, repMin: null, repMax: null } as LiftPreferenceRow
const SET_AT = new Date('2026-11-20T00:00:00Z')
const PREFS: { name: string; rows: Record<string, Partial<LiftPreferenceRow>>; range: boolean }[] = [
  { name: 'none', rows: {}, range: false },
  { name: 'rest', rows: { 'Lift s': { restSec: 60 } }, range: false },
  { name: 'one-off', rows: { 'Lift s': { nextLoadStep: 'lighter', setsDelta: 1, oneShotSetAt: SET_AT } }, range: false },
  { name: 'range 12-15', rows: { 'Lift s': { repMin: 12, repMax: 15 } }, range: true },
  { name: 'range 3-5', rows: { 'Lift s': { repMin: 3, repMax: 5 }, 'Lift a': { repMin: 15, repMax: 20 } }, range: true },
  { name: 'range + rest + one-off', rows: { 'Lift s': { repMin: 10, repMax: 12, restSec: 90, nextLoadStep: 'heavier', oneShotSetAt: SET_AT } }, range: true },
]

function signalsWith(base: unknown, rows: Map<string, LiftPreferenceRow>, weekStart: string) {
  const sig = structuredClone(base) as { exercises: { name: string; liftPreference?: unknown }[] }
  const { prefs } = preferencesFromRows(rows, weekStart)
  for (const ex of sig.exercises) {
    const preference = prefs.get(ex.name)
    if (preference) ex.liftPreference = { preference, basisKg: 100 }
  }
  return sig
}

describe('stored plans and re-fits, no race, against main (#4128, #4007, #4137)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-21T02:00:00Z'))
  })
  afterEach(() => { vi.useRealTimers() })

  it('runs every case and holds the invariants that need no main', async () => {
    const dump = process.env.DIFF_DUMP
    if (dump) writeFileSync(dump, '')
    const weekStart = startOfWeekInTz(TZ)
    const counts = { generated: 0, refit: 0, refitNoBaseline: 0, withRecord: 0 }
    let n = 0
    for (const sc of SCENARIOS) for (const kind of KINDS) for (const preset of PRESETS) for (const pref of PREFS) {
      const rows = new Map(Object.entries(pref.rows).map(([name, r]) => [name, { ...ROW, ...r } as LiftPreferenceRow]))
      const stored: AiPrescription[] = []
      const program = {
        id: 'prog-1', createdAt: new Date(0), trainingGoal: 'strength', phaseMode: kind,
        sessions: [{ id: SESSION_ID, timeBudgetMinutes: 90, exercises: NAMES.map(exerciseName => ({ exerciseName })) }],
      }
      const repo = fakeRepo(sc.phase, stored, {
        getActiveProgramWithStructureStamp: async () => ({ program, structure: 'stamp' }),
        getActiveProgram: async () => program,
        listExercisePreferences: async (_u: string, names: string[]) => new Map(names.filter(x => rows.has(x)).map(x => [x, rows.get(x)!])),
        storePrescription: async (_u: string, _s: string, p: AiPrescription) => { stored.push(p); return true },
        storePrescriptionForCurrentPreferences: async (_u: string, _s: string, p: AiPrescription, _e: Date, _st: string, _g: unknown, g: { finalize: (p: AiPrescription) => AiPrescription }) => {
          stored.push(g.finalize(p)); return { stored: true, prescription: p }
        },
        getLastExerciseLogsBatch: async () => new Map(),
        listPersonalRecords: async () => new Map(),
        getLastRealOneRmBatch: async () => new Map(),
        getExerciseEstimates: async () => [],
      }) as WorkoutRepository
      mocks.signals = signalsWith(sc.signals, rows, weekStart)
      mocks.model = sc.model
      const key = [sc.name, kind, preset ?? 'default', pref.name].join(' | ')
      const result = await generatePrescriptionForSession(`user-4128-diff-${n++}`, SESSION_ID, repo, TZ, undefined, preset)
      const plan = stored[stored.length - 1]
      const line = JSON.stringify({ key, stored: stored.length, plan: plan ?? null, result })
      if (dump) appendFileSync(dump, line + '\n')
      counts.generated++
      expect(plan, key).toBeTruthy()
      // Invariant 1: no rep range, or not the AI plan, and the plan carries no `generated` record.
      const hasRecord = JSON.stringify(plan).includes('"generated"')
      if (hasRecord) counts.withRecord++
      if (!pref.range || kind !== 'ai_dynamic') expect(hasRecord, `${key}: a record where no rep range applied`).toBe(false)

      // Re-fits of the stored plan to each preset (no model; signals mocked, the budget stage real).
      for (const to of ['short', 'standard', 'long'] as const) {
        const refitStored: AiPrescription[] = []
        const refitRepo = {
          getActiveProgramWithStructureStamp: async () => ({ program, structure: 'stamp' }),
          getSessionPeriodization: async () => ({ phase: sc.phase, phaseStartedAt: new Date(0), prescription: structuredClone(plan), prescriptionStatus: 'accepted', prescriptionExpiresAt: new Date(Date.now() + 5 * 86_400_000) }),
          storePrescription: async (_u: string, _s: string, p: AiPrescription) => { refitStored.push(p); return true },
        } as unknown as WorkoutRepository
        const res = await refitPrescriptionToBudget(`user-4128-refit-${n}`, SESSION_ID, refitRepo, TZ, to, new Date())
        counts.refit++
        if (!res.ok) counts.refitNoBaseline++
        const refitLine = JSON.stringify({ key: `${key} | refit ${to}`, ok: res.ok, reason: res.ok ? null : res.reason, plan: refitStored[0] ?? null })
        if (dump) appendFileSync(dump, refitLine + '\n')
        if (!pref.range || kind !== 'ai_dynamic') expect(refitLine.includes('"generated"'), `${key} refit ${to}`).toBe(false)
      }
    }
    console.info(`[4128 differential] ${counts.generated} generations, ${counts.refit} re-fits (${counts.refitNoBaseline} not re-fittable), ${counts.withRecord} plans carry the record`)
    expect(counts.generated).toBe(SCENARIOS.length * KINDS.length * PRESETS.length * PREFS.length)
    expect(counts.withRecord).toBeGreaterThan(0)
  }, 300_000)
})
