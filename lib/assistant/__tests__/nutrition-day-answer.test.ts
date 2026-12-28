// #5287. The nutrition-day answer over a stub repository: its exact shape, what a failed read does,
// rounding, and the targets that are no target. No database. Names and numbers are made up.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WorkoutRepository } from '@/lib/data/repository'

const reported = vi.hoisted(() => [] as string[])
vi.mock('@/lib/observability', () => ({ reportServerError: (e: Error) => { reported.push(e.message) } }))

import { readNutritionDay, reportLostReads, type LostNutritionReads, type NutritionDayAnswer } from '../nutrition-day'

const DAY = '2026-03-10'
const TOP = ['date', 'extra', 'remaining', 'targets', 'timezone', 'totals', 'updated_at']
const FIGURES = ['calories_kcal', 'carbs_g', 'fat_g', 'fibre_g', 'protein_g']
const NONE = { calories_kcal: null, protein_g: null, carbs_g: null, fat_g: null, fibre_g: null }

/** Every read answers with nothing unless a test says otherwise. */
function stub(over: Record<string, unknown> = {}): WorkoutRepository {
  const nothing: Record<string, unknown> = {
    getNutritionTargets: null, getUserGoals: null, getUserById: null, getBodyFatCalibration: null,
    getLatestMeasuredRmr: null, getActiveMealPlan: null, getLatestFoodLogChange: null,
    getAvgBpmBySession: new Map(), nutrientDaysAndSlots: { days: [], slots: [] },
  }
  return new Proxy({}, {
    get: (_t, name: string) => {
      if (name === 'then') return undefined
      if (name in over) return over[name]
      return async () => (name in nothing ? nothing[name] : [])
    },
  }) as WorkoutRepository
}

const summary = (calories: number, proteinG: number, carbsG: number, fatG: number) =>
  async () => [{ date: DAY, calories, proteinG, carbsG, fatG }]
const targets = (t: Record<string, number>) => async () => ({ id: 'x', userId: 'u', ...t })
const fails = async () => { throw new Error('Failed query: select 1 params: made-up-secret') }

const read = (over?: Record<string, unknown>) => readNutritionDay(stub(over), 'u', 'Australia/Brisbane', DAY)

function expectShape(a: NutritionDayAnswer, extraKeys: string[] = []) {
  expect(Object.keys(a).sort()).toEqual([...TOP, ...extraKeys].sort())
  for (const block of [a.totals, a.targets, a.remaining]) expect(Object.keys(block).sort()).toEqual(FIGURES)
  expect(Object.keys(a.extra).sort()).toEqual(['exercise_kcal', 'water_ml'])
}

beforeEach(() => {
  reported.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the nutrition-day answer (#5287)', () => {
  it('has every key on an empty day, with null and never 0', async () => {
    const a = await read()
    expectShape(a)
    expect(a).toEqual({
      date: DAY, timezone: 'Australia/Brisbane', updated_at: null,
      totals: NONE, targets: NONE, remaining: NONE, extra: { water_ml: null, exercise_kcal: null },
    })
  })

  it('rounds, takes what is left from the rounded figures, and never answers -0', async () => {
    const a = await read({
      listFoodLogsSummary: summary(1500.4, 100.04, 200.25, 50.02),
      getNutritionTargets: targets({ proteinG: 100, carbsG: 250.55, fatG: 50, fiberG: 30 }),
      nutrientDaysAndSlots: async () => ({ days: [{ date: DAY, fibreG: 12.34 }], slots: [] }),
    })
    expect(a.totals).toEqual({ calories_kcal: 1500, protein_g: 100, carbs_g: 200.3, fat_g: 50, fibre_g: 12.3 })
    expect(a.targets).toEqual({ calories_kcal: null, protein_g: 100, carbs_g: 250.6, fat_g: 50, fibre_g: 30 })
    expect(a.remaining).toEqual({ calories_kcal: null, protein_g: 0, carbs_g: 50.3, fat_g: 0, fibre_g: 17.7 })
    expect(Object.is(a.remaining.protein_g, 0)).toBe(true)
    expect(Object.is(a.remaining.fat_g, 0)).toBe(true)
  })

  it('treats a stored target of 0 or less as none', async () => {
    const a = await read({
      listFoodLogsSummary: summary(500, 20, 30, 10),
      getNutritionTargets: targets({ proteinG: 0, carbsG: -5, fatG: 40, fiberG: 0 }),
    })
    expect(a.targets).toMatchObject({ protein_g: null, carbs_g: null, fat_g: 40, fibre_g: null })
    expect(a.remaining).toMatchObject({ protein_g: null, carbs_g: null, fat_g: 30, fibre_g: null })
  })

  it('gives null totals and remaining, never 0, when the food read fails', async () => {
    const a = await read({ listFoodLogsSummary: fails, getNutritionTargets: targets({ proteinG: 100, carbsG: 200, fatG: 50 }) })
    expectShape(a, ['degraded'])
    expect(a.degraded).toEqual(['food'])
    expect(a.totals).toEqual(NONE)
    expect(a.remaining).toEqual(NONE)
    expect(a.targets.protein_g).toBe(100)
  })

  it('does the same when the meal estimates fail, though the food was read', async () => {
    const a = await read({
      listFoodLogsSummary: summary(900, 40, 90, 30), listPlanMealAnswersRange: fails, listPlanMealAnswers: fails,
    })
    expect(a.degraded).toEqual(['meal estimates'])
    expect(a.totals).toEqual(NONE)
  })

  it('keeps the other figures and names the read for any other failure, once each, sorted', async () => {
    const lost: LostNutritionReads = new Map()
    const a = await readNutritionDay(stub({
      listFoodLogsSummary: summary(900, 40, 90, 30),
      listBodyMetrics: fails, getLatestFoodLogChange: fails, nutrientDaysAndSlots: fails, getNutritionTargets: fails,
    }), 'u', 'Australia/Brisbane', DAY, lost)
    expectShape(a, ['degraded'])
    expect(a.degraded).toEqual(['body metrics', 'fibre', 'food changes', 'targets'])
    expect(a.totals).toEqual({ calories_kcal: 900, protein_g: 40, carbs_g: 90, fat_g: 30, fibre_g: null })
    expect(a.updated_at).toBeNull()
    // Nothing is recorded from inside the read; the caller records it, without the error's own words.
    expect(reported).toEqual([])
    reportLostReads('u', lost)
    expect(reported).toHaveLength(a.degraded!.length)
    expect(reported.join(' ')).not.toContain('made-up-secret')
  })

  it('stamps the last change in the account zone with its offset', async () => {
    const a = await readNutritionDay(
      stub({ getLatestFoodLogChange: async () => new Date('2026-03-10T01:05:09Z') }), 'u', 'Asia/Kolkata', DAY)
    expect(a.updated_at).toBe('2026-03-10T06:35:09+05:30')
  })
})
