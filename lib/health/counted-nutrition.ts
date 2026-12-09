import type { WorkoutRepository } from '@/lib/data/repository'
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { countedIntakeKcal } from '@trainingai/shared/nutrition/counted-intake'
import { countedEstimatesForRange } from './energy-balance-service'

/** A day's counted nutrition: the logged macros, with calories as the ring counts them. */
export interface CountedNutritionDay { date: string; calories: number; proteinG: number; carbsG: number; fatG: number }

/**
 * Each day `from`..`to` that has food logged or a counted plan-meal estimate, as the Nutrition ring
 * and the weekly summary count it (#4318): logged calories plus the counted estimates
 * (`countedIntakeKcal`), the macros as logged. A day with neither is absent (a gap, not a zero).
 * `/api/nutrition/weekly-summary` and the Coach's trend series read this one function.
 */
export async function countedNutritionByDay(
  repo: WorkoutRepository, userId: string, from: string, to: string,
  /** Told when the estimate reads fail (the days then count no estimate). The weekly summary passes none and is unchanged. */
  onReadFailure?: (read: string) => void,
): Promise<Map<string, CountedNutritionDay>> {
  const summary = await repo.listFoodLogsSummary(userId, from, to)
  const byDate = new Map(summary.map(r => [r.date, r]))
  const dates: string[] = []
  for (let d = from; d <= to; d = shiftDateStr(d, 1)) dates.push(d)
  const estimatesByDate = await countedEstimatesForRange(repo, userId, dates, undefined, onReadFailure)
  const out = new Map<string, CountedNutritionDay>()
  for (const date of dates) {
    const row = byDate.get(date)
    const estimates = estimatesByDate.get(date) ?? []
    if (!row && estimates.length === 0) continue
    const base = row ?? { date, calories: 0, proteinG: 0, carbsG: 0, fatG: 0 }
    out.set(date, { ...base, calories: countedIntakeKcal({ loggedKcal: base.calories, estimates }) })
  }
  return out
}
