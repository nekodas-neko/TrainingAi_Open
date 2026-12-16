import { foodItemIdentityKey, type FoodItemIdentityFields } from './food-item-identity'
import { median } from '../stats'

/**
 * What I ate before my sessions (#4833): for the last few finished workouts of one program session, the foods logged
 * 1 to 4 hours before the start, most often first. One food is one `foodItemIdentityKey`, so two saved copies of a
 * food read as one. A food counts once per workout: its portion is the protein and carbohydrate of everything of it
 * eaten in that window (per-serving grams times the `quantity_multiplier`), and its minutes are those of the log
 * nearest the start. Across workouts each figure is the median of the workouts it appeared in.
 *
 * The eaten time is `food_logs.logged_at` as `resolveEatenAt` set it. A backfilled log, one whose eaten time is a
 * midpoint rather than a clock, is left out and counted, and a workout whose window held only backfilled logs is
 * "unknown", not "nothing logged". It describes; it sets no target and gives no advice. Pure: no I/O.
 */
export const PRE_SESSION_WORKOUTS = 5
/** Nearest and furthest a food may be before the start, in minutes. */
export const PRE_SESSION_NEAR_MIN = 60
export const PRE_SESSION_FAR_MIN = 240
export const PRE_SESSION_TOP = 10

export interface PreSessionLog extends FoodItemIdentityFields {
  /** Which workout of the answer this log belongs to: 0 is the newest. */
  workout: number
  /** Whole minutes from the log's eaten time to the workout's start. */
  minutesBefore: number
  /** The log's `quantity_multiplier`. */
  quantity: number
  backfilled: boolean
}

export interface PreSessionFood {
  name: string
  brand: string | null
  /** Workouts of the ones counted that this food was eaten before. */
  workouts: number
  /** Median across those workouts, whole minutes. */
  minutesBefore: number
  proteinG: number
  carbsG: number
}

export interface PreSessionFoods {
  /** The finished workouts looked at, at most five. */
  workouts: number
  /** Of those, how many had at least one food in the window. */
  withFood: number
  /** Of those, how many had nothing logged in the window. */
  nothing: number
  /** Of those, how many had only backfilled foods there, so the time is unknown. */
  unknown: number
  /** Backfilled logs left out. */
  backfilledLogs: number
  foods: PreSessionFood[]
}

const finite = (n: number | null | undefined) => (typeof n === 'number' && Number.isFinite(n) ? n : 0)
const round1 = (n: number) => Math.round(n * 10) / 10

export function preSessionFoods(workouts: number, logs: readonly PreSessionLog[]): PreSessionFoods {
  const withFoodAt = new Set<number>()
  const backfilledAt = new Set<number>()
  let backfilledLogs = 0
  type Entry = { name: string; brand: string | null; minutes: number; protein: number; carbs: number }
  const byFood = new Map<string, Map<number, Entry>>()
  for (const log of logs) {
    if (log.workout < 0 || log.workout >= workouts) continue
    if (log.backfilled) {
      backfilledAt.add(log.workout)
      backfilledLogs += 1
      continue
    }
    if (log.minutesBefore < PRE_SESSION_NEAR_MIN || log.minutesBefore > PRE_SESSION_FAR_MIN) continue
    withFoodAt.add(log.workout)
    const key = foodItemIdentityKey(log)
    const perWorkout = byFood.get(key) ?? new Map<number, Entry>()
    const entry = perWorkout.get(log.workout)
    const protein = finite(log.proteinG) * finite(log.quantity)
    const carbs = finite(log.carbsG) * finite(log.quantity)
    perWorkout.set(log.workout, {
      name: log.name.trim(),
      brand: log.brand?.trim() || null,
      // The log nearest the start stands for the food in this workout; the portions add.
      minutes: entry ? Math.min(entry.minutes, log.minutesBefore) : log.minutesBefore,
      protein: (entry?.protein ?? 0) + protein,
      carbs: (entry?.carbs ?? 0) + carbs,
    })
    byFood.set(key, perWorkout)
  }
  const foods = [...byFood.values()]
    .map((perWorkout): PreSessionFood => {
      const entries = [...perWorkout.values()]
      return {
        name: entries[0].name,
        brand: entries[0].brand,
        workouts: entries.length,
        minutesBefore: Math.round(median(entries.map((e) => e.minutes)) ?? 0),
        proteinG: round1(median(entries.map((e) => e.protein)) ?? 0),
        carbsG: round1(median(entries.map((e) => e.carbs)) ?? 0),
      }
    })
    .sort((a, b) => b.workouts - a.workouts || a.name.localeCompare(b.name) || (a.brand ?? '').localeCompare(b.brand ?? ''))
    .slice(0, PRE_SESSION_TOP)
  let nothing = 0
  let unknown = 0
  for (let i = 0; i < workouts; i += 1) {
    if (withFoodAt.has(i)) continue
    if (backfilledAt.has(i)) unknown += 1
    else nothing += 1
  }
  return { workouts, withFood: withFoodAt.size, nothing, unknown, backfilledLogs, foods }
}
