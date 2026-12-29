import type { FoodLogWithItem, MealType, NutritionIngredient } from '@trainingai/shared/types/nutrition'
import { DEFAULT_TZ, msToHHMMInTz } from '../date-utils'
import { logFoodEntries } from '@trainingai/shared/nutrition/log-food'
import { splitLoggableIngredients } from './quantity-bounds'
import { ingredientToEntry } from './food-source'

/**
 * Logging a meal the plan suggested.
 *
 * Q-187 phase 2 is the automatic prefill — the day's meals filled in with a yes/no per meal, plus
 * the "prefilled but unconfirmed" state that has to exist so the energy-balance bar never reports
 * food nobody ate. **This is deliberately the half that needs none of that**: the user taps the
 * button, so the tap IS the confirmation. There is no unconfirmed state to invent, no new table,
 * and no risk of totals counting a meal that was only suggested.
 *
 * It also means the plan finally does something on the day it is for. Until this, a plan told you
 * what to eat and then played no part in the day at all.
 */

export { ingredientToEntry }

// The window rule lives in a dependency-free module so the server can store a derived type without
// importing this file's client-side logging path (LA-172).
export { mealTypeForHour } from './meal-type-for-time'
import { mealTypeForHour } from './meal-type-for-time'

export interface PlanMealToLog {
  name: string
  ingredients: NutritionIngredient[]
  /** The plan's own bucket for this meal, when it has one. */
  mealTypeId?: string | null
  /** 'HH:MM' — used to pick a bucket when the meal has none of its own. */
  suggestedTime?: string | null
}

/**
 * Log every ingredient of a planned meal as its own food log.
 *
 * Per-ingredient rather than one lump, so the day's entry reads like food rather than like a plan,
 * and so a single item can be edited or removed afterwards without discarding the meal.
 *
 * The bucket is the meal's own `mealTypeId` when it has one; otherwise the plan's suggested time,
 * which is more honest than "now" — logging the 07:00 breakfast at 3pm should still land under
 * breakfast.
 */
export async function logPlanMeal(
  meal: PlanMealToLog,
  mealTypes: MealType[],
  date: string,
  userId?: string,
  now: Date = new Date(),
  tz: string = DEFAULT_TZ,
): Promise<{ logs: FoodLogWithItem[]; dropped: string[] }> {
  if (meal.ingredients.length === 0) {
    throw new Error('This meal has no ingredients to log')
  }
  // #4319. An ingredient too small to log (a 0.4 g pinch of salt) is left out and named in `dropped`,
  // rather than refusing the whole meal.
  const { kept, dropped } = splitLoggableIngredients(meal.ingredients)
  if (kept.length === 0) {
    throw new Error('Every ingredient in this meal is too small to log')
  }

  const suggestedHour = meal.suggestedTime
    ? Number.parseInt(meal.suggestedTime.split(':')[0] ?? '', 10)
    : Number.NaN
  // The hour in the caller's zone, not the device's: this takes `tz` for exactly this reason, and a
  // phone set to another zone would otherwise file a 7 am log under dinner.
  const hour = Number.isFinite(suggestedHour) ? suggestedHour : Number(msToHHMMInTz(now, tz).slice(0, 2))

  const mealTypeId = meal.mealTypeId ?? mealTypeForHour(mealTypes, hour)
  if (!mealTypeId) throw new Error('No meal type available')

  const logs = await logFoodEntries(kept.map(ingredientToEntry), date, mealTypeId, userId, tz)
  return { logs, dropped }
}
