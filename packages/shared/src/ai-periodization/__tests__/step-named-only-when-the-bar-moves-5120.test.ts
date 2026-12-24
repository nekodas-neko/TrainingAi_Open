// #5120: "Heavier" and "Lighter, as you asked" only where the bar differs from the same generation without
// that step, in that direction. Generation with the model mocked (0 real model calls). Made-up numbers.
import { writeFileSync } from 'node:fs'
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import type { AiPrescription } from '@trainingai/shared/types/ai-periodization'
import { prescribedBar } from '../../workout/load-rounding'
import { NOTE_HEAVIER, NOTE_LIGHTER, planRowNote } from '../plan-note'
import { normalizeStoredPrescription } from '../reconcile-prescription'
import { SESSION_ID, fakeRepo, exercise, signals as signalsWith } from './fixtures/lift-preference-scenarios'
import type { PrescriptionSignals } from '../signals'

const mocks = vi.hoisted(() => ({ signals: null as unknown, model: null as unknown }))
vi.mock('../signals', async importOriginal => ({
  ...(await importOriginal<typeof import('../signals')>()),
  aggregateSignals: async () => mocks.signals,
}))
vi.mock('@/lib/ai/instrument', () => ({ loggedGenerateObject: async () => {
  if (!mocks.model) throw new Error('model unavailable (test)')
  return { object: structuredClone(mocks.model) }
} }))
const { generatePrescriptionForSession } = await import('../generate-prescription')

type Ex = PrescriptionSignals['exercises'][number]
interface Case { goal: string; basis: number; main: number; second: number; equipment: 'cable' | 'barbell'; step: 'heavier' | 'lighter'; mainToo?: boolean; model?: 'fails' }
let n = 0
const plans: Record<string, unknown> = {}
async function generate(c: Case, asked: boolean): Promise<AiPrescription> {
  const shot = { loadStep: c.step, setsDelta: null, setAt: new Date('2026-11-20T00:00:00Z') }
  const lp = { liftPreference: { preference: { repRange: null, restSec: null, oneShot: shot }, basisKg: c.basis } }
  const plain = { liftPreference: { preference: { repRange: null, restSec: null, oneShot: null }, basisKg: c.basis } }
  const style = (pct: number) => ({ baseSets: [0, 1, 2].map(() => ({ pct, reps: 8, restSec: 150 })) })
  mocks.signals = signalsWith({ trainingGoal: c.goal as never, exercises: [
    exercise('p', 'primary', 'quadriceps', { ...(c.mainToo ? lp : plain), ...style(c.main) } as Partial<Ex>),
    exercise('s', 'secondary', 'back', { ...(asked ? lp : plain), ...style(c.second), equipment: [c.equipment] } as Partial<Ex>),
  ] })
  mocks.model = c.model ? null : { phase: 'accumulation', phase_action: 'stay', deload: false, reasoning: 'test plan', exercises: [
    { session_exercise_id: 'p', name: 'Lift p', sets: 3, reps: 8, pct: c.main, rest_sec: 150 },
    { session_exercise_id: 's', name: 'Lift s', sets: 3, reps: 8, pct: c.second, rest_sec: 150 },
  ] }
  const stored: AiPrescription[] = []
  await generatePrescriptionForSession(`user-5120-${++n}`, SESSION_ID, fakeRepo('accumulation', stored), 'Australia/Brisbane')
  plans[`${JSON.stringify(c)} ${asked}`] = stored[0]
  return stored[0]
}
/** The second lift's note with the step asked for, and both bars. */
async function run(c: Case) {
  const [withStep, without] = [await generate(c, true), await generate(c, false)]
  const roles = new Map([['p', 'primary'], ['s', 'secondary']])
  const [a, b] = [withStep, without].map(p => normalizeStoredPrescription(p, 'accumulation', roles).exercises.find(e => e.sessionExerciseId === 's')!)
  const note = planRowNote(a, withStep.checkinHold).note
  return { note, pct: [a.pct, b.pct], bar: [a, b].map(r => prescribedBar(c.basis, r.pct, [c.equipment])!) }
}

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-21T02:00:00Z')) })
afterAll(() => {
  vi.useRealTimers()
  if (process.env.DUMP_5120) writeFileSync(process.env.DUMP_5120, JSON.stringify(plans, (k, v) => k === 'loadStepUnseen' ? undefined : v, 1))
})

describe('a step the role cap makes no difference to is not named', () => {
  const base = { goal: 'hypertrophy', basis: 76, main: 72, step: 'lighter' as const }
  it('cable: the stepped load is on the cap’s plate', async () => {
    const got = await run({ ...base, second: 73, equipment: 'cable' })
    expect(got.pct[0]).toBeLessThan(got.pct[1])
    expect(got.bar[0]).toBe(got.bar[1])
    expect(got.note).not.toBe(NOTE_LIGHTER)
  })
  it('barbell: the stepped load is on the cap’s plate', async () => {
    const got = await run({ ...base, second: 74, equipment: 'barbell' })
    expect(got.pct[0]).toBeLessThan(got.pct[1])
    expect(got.bar[0]).toBe(got.bar[1])
    expect(got.note).not.toBe(NOTE_LIGHTER)
  })

  const SWEEP: Case[] = []
  for (const goal of ['hypertrophy', 'strength']) for (let basis = 60; basis <= 120; basis += 4) for (const main of [70, 72, 75])
    for (const second of [68, 70, 72, 73, 75, 78]) for (const equipment of ['cable', 'barbell'] as const) for (const step of ['heavier', 'lighter'] as const)
      SWEEP.push({ goal, basis, main, second, equipment, step })
  // The rules fallback (the model call failed) records the step too, and the reader caps its rows.
  for (const c of SWEEP.filter((_, i) => i % 5 === 0)) SWEEP.push({ ...c, model: 'fails' })
  it('whenever the note says heavier or lighter, the bar differs that way', async () => {
    const wrong: string[] = []
    let named = 0, samePct = 0
    for (const c of SWEEP) {
      const got = await run(c)
      if (got.pct[0] === got.pct[1]) samePct += 1
      if (got.note !== NOTE_HEAVIER && got.note !== NOTE_LIGHTER) continue
      named += 1
      if (got.note === NOTE_HEAVIER ? got.bar[0] <= got.bar[1] : got.bar[0] >= got.bar[1]) wrong.push(`${JSON.stringify(c)} ${got.pct} ${got.bar}`)
    }
    expect({ count: wrong.length, first: wrong.slice(0, 4) }).toEqual({ count: 0, first: [] })
    expect(named).toBeGreaterThan(100)
    expect(samePct).toBeGreaterThan(0)
  }, 300_000)

  it('the stepped load at exactly the percentage it would have had without it', async () => {
    const at: Case[] = []
    for (const c of SWEEP.filter(s => s.step === 'lighter' && s.equipment === 'cable')) {
      const got = await run(c)
      if (got.pct[0] !== got.pct[1] || got.note === NOTE_HEAVIER) continue
      at.push(c)
      expect(got.note, JSON.stringify(c)).not.toBe(NOTE_LIGHTER)
      if (at.length === 3) break
    }
    expect(at.length).toBeGreaterThan(0)
  }, 300_000)
})
