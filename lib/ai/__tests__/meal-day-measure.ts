// #5065 — the measured run for the whole-day meal prompt: the one case, several times, under a ceiling of
// at most 6 requests, and a report of each meal against its targets. The owner's yes is #5081.
//
// ⚠️ NOTHING HERE MAKES A REQUEST BY ITSELF. It runs from `live-measurement.live.test.ts` behind
// `mealDayGate`, and in CI against the fake Gemini (`meal-day-measure.test.ts`).
//
// It uses nothing this change added to the route, so it also runs against the route as it was, which is
// how "before" is measured. The report holds numbers from the made-up seed account and the food names of
// the replies; it is written outside the source tree.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { dominantMacro } from '@trainingai/shared/nutrition/meal-split'
import { mealFit, type MacroTotals } from '@trainingai/shared/nutrition/meal-macro-fit'
import { KCAL_PER_G } from '@trainingai/shared/nutrition/atwater'
import type { NutritionIngredient } from '@trainingai/shared/types/nutrition'
import { liveGate, LiveRun, type Gate, type LiveCase } from './live-harness'
import { printReport, scratchLiveDeps, type SuiteDeps } from './live-suite'

export const MEAL_APPROVAL_ISSUE = '5081'
/** The owner's yes: at most 6 real requests, once. A run may only ask for fewer. */
export const MEAL_CEILING = 6
export const MEAL_COUNT = 3

type Env = Record<string, string | undefined>

/** The ceiling passed in, or null when it is missing, not a whole number from 1, or above `MEAL_CEILING`. */
export function mealDayCeiling(env: Env = process.env): number | null {
  const raw = env.LIVE_AI_CEILING?.trim()
  if (!raw || !/^\d+$/.test(raw)) return null
  const n = Number(raw)
  return n >= 1 && n <= MEAL_CEILING ? n : null
}

/** `liveGate` under this run's approval, plus a ceiling. */
export function mealDayGate(env: Env = process.env): Gate {
  const gate = liveGate(env, MEAL_APPROVAL_ISSUE)
  if (!gate.open) return gate
  if (mealDayCeiling(env) === null) return { open: false, reason: `LIVE_AI_CEILING is not a number from 1 to ${MEAL_CEILING}` }
  return gate
}

// ── Reading a plan ──────────────────────────────────────────────────────────────

/** Fat's share of a protein source's energy from which it counts as a fatty one (salmon, eggs, chicken thigh). */
export const FATTY_MAIN_FAT_SHARE = 0.4
/** An added fat under this many grams in the finished meal is a trace and is not counted. */
export const ADDED_FAT_MIN_G = 3

const fatGrams = (i: NutritionIngredient) => (i.fatPer100g * i.weightG) / 100

/** The main protein food of a meal, whether it is a fatty one, and the added fats beside it. */
export function fatOfMain(ingredients: NutritionIngredient[]) {
  const proteins = ingredients.filter(i => dominantMacro(i) === 'protein')
  const main = proteins.sort((a, b) => b.proteinPer100g * b.weightG - a.proteinPer100g * a.weightG)[0]
  const energy = main
    ? main.proteinPer100g * KCAL_PER_G.protein + main.carbsPer100g * KCAL_PER_G.carbs + main.fatPer100g * KCAL_PER_G.fat
    : 0
  const fattyMain = energy > 0 && (main.fatPer100g * KCAL_PER_G.fat) / energy >= FATTY_MAIN_FAT_SHARE
  const added = ingredients.filter(i => i !== main && dominantMacro(i) === 'fat' && fatGrams(i) >= ADDED_FAT_MIN_G)
  return { main: main?.name ?? null, fattyMain, added: added.map(i => i.name), addedFatG: Math.round(added.reduce((s, i) => s + fatGrams(i), 0)) }
}

interface PlanMeal {
  ingredients: NutritionIngredient[]
  actual: MacroTotals | null
  targetCalories: number
  targetProteinG: number
  targetCarbsG: number
  targetFatG: number
}

export interface PlanRun {
  run: number
  http: number
  requests: number
  /** A request of this plan was stopped at the ceiling, so a top-up may be missing: not comparable. */
  cut: boolean
  meals: PlanMeal[] | null
}

/** The report's lines: each plan, each meal's target and result, what `mealFit` marks over, and the fats. */
export function reportLines(label: string, runs: PlanRun[]): string[] {
  const lines = [`[meal-day] label=${label} plans=${runs.length} requests=${runs.reduce((s, r) => s + r.requests, 0)}`]
  let meals = 0, fatOver = 0, caloriesOver = 0, doubled = 0
  for (const r of runs) {
    lines.push(`plan ${r.run}: http=${r.http} requests=${r.requests} cut-by-ceiling=${r.cut}${r.meals ? '' : ' no-plan'}`)
    r.meals?.forEach((m, i) => {
      const target = { calories: m.targetCalories, proteinG: m.targetProteinG, carbsG: m.targetCarbsG, fatG: m.targetFatG }
      const actual = m.actual ?? { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 }
      const fit = mealFit(actual, target)
      const over = (['calories', 'protein', 'carbs', 'fat'] as const).filter(k => fit[k].status === 'over')
      const f = fatOfMain(m.ingredients)
      meals++
      if (over.includes('fat')) fatOver++
      if (over.includes('calories')) caloriesOver++
      if (f.fattyMain && f.added.length) doubled++
      const pair = (k: keyof MacroTotals) => `target ${target[k]} got ${Math.round(actual[k] * 10) / 10}`
      lines.push(
        `  meal ${i + 1}: kcal ${pair('calories')} | protein ${pair('proteinG')} | carbs ${pair('carbsG')} | fat ${pair('fatG')}`,
        `    over=${over.join(',') || 'none'} fatty-main=${f.fattyMain} fatty-main-with-added-fat=${f.fattyMain && f.added.length > 0} added-fat-g=${f.addedFatG}`,
        `    main=${f.main ?? 'none'} added=${f.added.join('; ') || 'none'}`,
      )
    })
  }
  lines.push(`[meal-day] meals=${meals} over-on-fat=${fatOver} over-on-calories=${caloriesOver} fatty-main-with-added-fat=${doubled}`)
  return lines
}

// ── The run ─────────────────────────────────────────────────────────────────────

/** The number-8 case of the twelve, `run` times over. One request is all a plan needs to be worth starting: the wire holds the ceiling. */
function mealDayCase(run: number): LiveCase {
  return {
    n: 8, id: `meal-plan-day-${run}`, feature: 'meal-plan', worstRequests: 1, stream: false,
    run: ctx => ctx.post('meal-plan', { mealCount: MEAL_COUNT }),
  }
}

export async function runMealDays(
  opts: { env?: Env; makeDeps?: (ceiling: number) => Promise<SuiteDeps>; print?: (line: string) => void } = {},
): Promise<{ skipped: string | null; runs: PlanRun[]; file: string | null }> {
  const env = opts.env ?? process.env
  const print = opts.print ?? printReport
  const gate = mealDayGate(env)
  if (!gate.open) {
    print(`[meal-day] skipped: ${gate.reason}`)
    return { skipped: gate.reason, runs: [], file: null }
  }
  const ceiling = mealDayCeiling(env)!
  const times = Number(env.LIVE_AI_MEAL_RUNS) >= 1 ? Math.floor(Number(env.LIVE_AI_MEAL_RUNS)) : ceiling
  const deps = await (opts.makeDeps ?? (c => scratchLiveDeps(env, c)))(ceiling)
  const runs: PlanRun[] = []
  let current = 0
  const live = new LiveRun({
    ...deps, print, ceiling,
    recorder: async (_c, res) => {
      const body = await res.json().catch(() => null) as { variants?: Array<{ meals: PlanMeal[] }> } | null
      runs.push({ run: current, http: res.status, requests: 0, cut: deps.meter.latched?.() ?? false, meals: body?.variants?.[0]?.meals ?? null })
      return null
    },
  })
  try {
    for (current = 1; current <= times; current++) {
      const result = await live.runCase(mealDayCase(current))
      const plan = runs.find(r => r.run === current)
      if (plan) plan.requests = result.requests ?? 0
    }
  } finally {
    deps.dispose?.()
  }
  const label = env.LIVE_AI_MEAL_LABEL?.trim().replace(/[^\w-]/g, '') || 'unlabelled'
  const file = env.LIVE_AI_MEAL_REPORT?.trim() || path.join(os.tmpdir(), `trainingai-meal-day-${label}-${Date.now()}.txt`)
  const lines = reportLines(label, runs)
  fs.writeFileSync(file, lines.join('\n') + '\n')
  for (const line of lines) print(line)
  print(`[meal-day] report written to ${file}`)
  return { skipped: null, runs, file }
}
