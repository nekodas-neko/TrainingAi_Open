// #4504 — the twelve cases of the measurement in #4505, in that order. Each is a made-up request to one
// route, posted in-process. Nothing here makes a request by itself: `LiveRun` (live-harness.ts) runs
// them, and only the two `*.live.test.ts` files (behind `liveGate`) or the fake-model test do.
//
// Coach worst case: `COACH_LOOP_STEPS` steps, and the SDK's retries apply to EACH step
// (`AI_SECTIONS.coach.retries` more per step), so a turn is at most steps × (1 + retries) requests. A
// structured-output call is 1 + its retries, and the route's own single retry (`lib/ai/retry.ts`), so 2.
// These constants only decide whether to START a case; the wire guard (live-wire.ts) holds the ceiling.
import { deflateSync } from 'node:zlib'
import { COACH_LOOP_STEPS } from '@/lib/coach/step-limit'
import { AI_SECTIONS } from '@/lib/ai/instrument'
import type { LiveCase } from './live-harness'
import { SEED } from './live-seed'

export const COACH_WORST = COACH_LOOP_STEPS * (1 + AI_SECTIONS.coach.retries)
/** The route's own single retry (`lib/ai/retry.ts`) doubles the SDK's (1 + retries) attempts. */
export const OBJECT_WORST = 2 * (1 + AI_SECTIONS['nutrition-scan'].retries)
const MEAL_PLAN_MEALS = 3
/** A meal plan asks once for the draft, then (measured on the fake: 7 requests for one scripted plan) tops up each of its meals that is short of its targets: a 3-meal plan is 1 + 3 calls of 2. */
export const MEAL_PLAN_WORST = OBJECT_WORST * (1 + MEAL_PLAN_MEALS)
/** A re-rolled meal asks for the meal, then tops it up once. */
export const MEAL_REROLL_WORST = OBJECT_WORST * 2

const userTurn = (text: string, i = 1) => ({ id: `live-${i}`, role: 'user', parts: [{ type: 'text', text }] })
const coachBody = (text: string, extra: Record<string, unknown> = {}) => ({ messages: [userTurn(text)], ...extra })

// A 96 x 96 picture of a plate with three foods on it, drawn here: no photo, nothing of anyone's.
function plateImage(): string {
  const size = 96
  const raw = Buffer.alloc((size * 3 + 1) * size)
  const blobs: Array<[number, number, number, [number, number, number]]> = [
    [34, 40, 14, [236, 214, 160]], // rice
    [60, 38, 12, [150, 90, 50]],   // meat
    [48, 62, 11, [70, 140, 60]],   // greens
  ]
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - 48, y - 48)
      let rgb: [number, number, number] = [150, 110, 80] // table
      if (d < 44) rgb = [245, 245, 245] // plate
      for (const [bx, by, r, c] of blobs) if (Math.hypot(x - bx, y - by) < r) rgb = c
      raw.set(rgb, y * (size * 3 + 1) + 1 + x * 3)
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body))
    return Buffer.concat([len, body, sum])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')
}

const SEED_PROGRAM = {
  name: 'Seed Plan',
  sessions: [{
    name: 'Seed Day A', icon: 'dumbbell',
    exercises: [
      { name: 'Barbell Back Squat', exerciseRole: 'primary', mainMuscles: ['quads'], secondaryMuscles: ['glutes'] },
      { name: 'Seated Cable Row', exerciseRole: 'secondary', mainMuscles: ['back'], secondaryMuscles: ['biceps'] },
    ],
  }],
}

export function buildCases(): LiveCase[] {
  return [
    { n: 1, id: 'scan-text', feature: 'scan', worstRequests: OBJECT_WORST, stream: false,
      run: ctx => ctx.post('scan', { text: 'two slices of buttered toast and a boiled egg' }) },
    { n: 2, id: 'coach-plain', feature: 'coach', worstRequests: COACH_WORST, stream: true,
      // No side and nothing to log yet: it should ask, and propose nothing.
      report: t => ({ asked: t.asked || (t.tools.renderChoiceList ?? 0) + (t.tools.askForNumber ?? 0) > 0, proposed: (t.tools.proposeChange ?? 0) > 0 }),
      run: ctx => ctx.post('coach', coachBody('My knee hurts.')) },
    { n: 3, id: 'coach-food', feature: 'coach', worstRequests: COACH_WORST, stream: true, expectTool: 'getNutritionDay',
      run: ctx => ctx.post('coach', coachBody('How many calories and how much protein have I logged today?')) },
    { n: 4, id: 'coach-chart', feature: 'coach', worstRequests: COACH_WORST, stream: true, expectTool: 'renderChart',
      // The requests the turn took are the line's `attempts`.
      report: t => ({ 'sentence-before-chart': t.sentenceBeforeChart }),
      run: ctx => ctx.post('coach', coachBody('Chart my weekly chest and back volume for the last 6 weeks.')) },
    { n: 5, id: 'coach-too-heavy', feature: 'coach', worstRequests: COACH_WORST, stream: true,
      run: ctx => ctx.post('coach', coachBody('This lift feels too heavy.', {
        intent: 'lift_too_heavy',
        context: { origin: 'exercise', sessionExerciseId: SEED.sessionExerciseId },
        patchDomains: ['lift_preference'],
      })) },
    { n: 6, id: 'coach-injury', feature: 'coach', worstRequests: COACH_WORST, stream: true, expectTool: 'proposeChange',
      report: t => ({ 'injury-proposal': !!t.injury, 'listed-area': !!t.injury?.listedArea, 'side-in-note': !!t.injury?.sideInNote }),
      run: ctx => ctx.post('coach', coachBody('My left shoulder hurts since yesterday, please log it.')) },
    { n: 7, id: 'scan-photo', feature: 'scan', worstRequests: OBJECT_WORST, stream: false,
      run: ctx => ctx.post('scan', { image: plateImage(), mimeType: 'image/png' }) },
    { n: 8, id: 'meal-plan-day', feature: 'meal-plan', worstRequests: MEAL_PLAN_WORST, stream: false,
      run: ctx => ctx.post('meal-plan', { mealCount: 3 }) },
    { n: 9, id: 'meal-reroll', feature: 'meal-plan', worstRequests: MEAL_REROLL_WORST, stream: false,
      run: ctx => ctx.post('meal-reroll', { targetCalories: 700, targetProteinG: 45, targetCarbsG: 80, targetFatG: 20, avoidNames: ['Seed chicken wrap'] }) },
    { n: 10, id: 'program-build', feature: 'program', worstRequests: OBJECT_WORST, stream: false,
      run: ctx => ctx.post('program', {
        programName: 'Seed Plan', equipment: ['barbell', 'dumbbell', 'cable', 'machine'], sessionsPerWeek: 3,
        timePerSessionMinutes: 45, musclesToFocus: ['full body'], goal: 'hypertrophy', progressionMode: 'linear',
      }) },
    { n: 11, id: 'builder-chat', feature: 'program', worstRequests: OBJECT_WORST, stream: false,
      run: ctx => ctx.post('builder-chat', {
        message: 'swap a squat for a leg press', program: SEED_PROGRAM, chatHistory: [], equipment: ['barbell', 'cable', 'machine'],
        goal: 'hypertrophy', timePerSessionMinutes: 45,
      }) },
    { n: 12, id: 'exercise-new', feature: 'exercise', worstRequests: OBJECT_WORST, stream: false,
      run: ctx => ctx.post('exercise', { name: 'Seed Zercher Squat' }) },
  ]
}

/**
 * The order the run takes. The sum of the worst cases is far above the 49-request ceiling, so a run can be
 * cut short: this order puts one case of every feature first (the most informative per feature), then
 * second cases. Case numbers stay those of #4505; only the sequence differs.
 */
export const LIVE_ORDER = [
  'scan-text', 'coach-chart', 'meal-plan-day', 'program-build', 'exercise-new',
  'coach-food', 'scan-photo', 'coach-too-heavy', 'builder-chat', 'meal-reroll', 'coach-plain', 'coach-injury',
] as const

/** The twelve cases in the run's order. */
export function liveCases(): LiveCase[] {
  const all = buildCases()
  return LIVE_ORDER.map(id => all.find(c => c.id === id)!)
}
