// #5287. One day's nutrition totals, targets and what is left, as `/api/assistant/nutrition/day`
// answers it. Every figure comes from the function the app's own screens use; nothing here is a
// second formula. Fields are picked one by one: no food, meal, body figure, goal or id can leave.
import { formatInTimeZone } from 'date-fns-tz'
import { NUTRITION_DAY_PATH } from '@trainingai/shared/assistant/key'
import { READ } from '@trainingai/shared/health/read-names'
import type { WorkoutRepository } from '@/lib/data/repository'
import { countedNutritionByDay } from '@/lib/health/counted-nutrition'
import { computeEnergyBalance, INTAKE_READS } from '@/lib/health/energy-balance-service'
import { reportServerError } from '@/lib/observability'
import { redactedFault } from '@/lib/observability/redacted-fault'
import { logError } from '@/lib/observability/log-error'

export { NUTRITION_DAY_PATH }

export interface NutritionFigures {
  calories_kcal: number | null
  protein_g: number | null
  carbs_g: number | null
  fat_g: number | null
  fibre_g: number | null
}

export interface NutritionDayAnswer {
  date: string
  timezone: string
  updated_at: string | null
  totals: NutritionFigures
  targets: NutritionFigures
  remaining: NutritionFigures
  extra: { water_ml: number | null; exercise_kcal: number | null }
  degraded?: string[]
}

// `+ 0` turns -0 into 0.
const whole = (v: number | null | undefined): number | null => (v == null ? null : Math.round(v) + 0)
const tenth = (v: number | null | undefined): number | null => (v == null ? null : Math.round(v * 10) / 10 + 0)

const NOTHING: NutritionFigures = { calories_kcal: null, protein_g: null, carbs_g: null, fat_g: null, fibre_g: null }

/** A stored target of 0 or less is no target. `shown` is the figure to answer with when it is one. */
function target(stored: number | null | undefined, shown: number | null | undefined = stored): number | null {
  if (stored != null && stored <= 0) return null
  const value = tenth(shown)
  return value != null && value > 0 ? value : null
}

/** Target minus total, from the two figures as answered, so the three always add up. */
function remaining(targets: NutritionFigures, totals: NutritionFigures): NutritionFigures {
  const left = (k: keyof NutritionFigures) => {
    const goal = targets[k], eaten = totals[k]
    return goal == null || eaten == null ? null : tenth(goal - eaten)
  }
  return {
    calories_kcal: left('calories_kcal'), protein_g: left('protein_g'), carbs_g: left('carbs_g'),
    fat_g: left('fat_g'), fibre_g: left('fibre_g'),
  }
}

/** The reads an answer lost: each name, with the error where this file caught it. */
export type LostNutritionReads = Map<string, unknown>

/**
 * One fault for each lost read, without the error's message. **Call it outside `runReadOnly`**: the
 * report's insert inherits the scope it is started in, is refused there, and is swallowed.
 */
export function reportLostReads(userId: string, lost: LostNutritionReads): void {
  for (const [name, err] of lost) {
    reportServerError(redactedFault(`nutrition day ${name} read failed`, err), { userId, url: NUTRITION_DAY_PATH })
  }
}

export async function readNutritionDay(
  repo: WorkoutRepository, userId: string, tz: string, date: string,
  /** Filled as reads fail, so the caller has them even when this throws. */
  failed: LostNutritionReads = new Map(),
): Promise<NutritionDayAnswer> {
  // The app's readers give a name alone; it must not replace an error already held.
  const onReadFailure = (read: string) => { if (!failed.has(read)) failed.set(read, undefined) }
  /** A read made here: a failure is named in the answer. */
  async function read<T>(name: string, run: () => Promise<T>): Promise<T | null> {
    try {
      return await run()
    } catch (err) {
      failed.set(name, err)
      logError('[nutrition-day] read failed', err)
      return null
    }
  }

  const [counted, energy, fibre, stored, water, changed] = await Promise.all([
    read(READ.food, async () => (await countedNutritionByDay(repo, userId, date, date, onReadFailure)).get(date) ?? null),
    read(READ.energyBalance, () => computeEnergyBalance(repo, userId, tz, date, onReadFailure)),
    read(READ.fibre, async () => (await repo.nutrientDaysAndSlots(userId, date, date)).days[0]?.fibreG ?? null),
    read(READ.targets, () => repo.getNutritionTargets(userId)),
    read(READ.bodyMetrics, async () => (await repo.listBodyMetrics(userId, date, date))[0]?.waterMl ?? null),
    read(READ.foodChanges, () => repo.getLatestFoodLogChange(userId, date)),
  ])

  // Without the food or the meal estimates, "eaten" is unknown. It is never answered as 0.
  const intakeLost = INTAKE_READS.some(name => failed.has(name))
  const totals: NutritionFigures = intakeLost || !counted ? NOTHING : {
    calories_kcal: whole(counted.calories),
    protein_g: tenth(counted.proteinG),
    carbs_g: tenth(counted.carbsG),
    fat_g: tenth(counted.fatG),
    fibre_g: tenth(fibre),
  }

  // The scaled macros are what the day calls for; the stored ones stand where there is nothing to scale.
  const scaled = energy?.macroTargets?.scaled
  const budget = energy?.balance?.budgetKcal
  const targets: NutritionFigures = {
    calories_kcal: whole(budget),
    protein_g: target(stored?.proteinG, scaled?.proteinG ?? stored?.proteinG),
    carbs_g: target(stored?.carbsG, scaled?.carbsG ?? stored?.carbsG),
    fat_g: target(stored?.fatG, scaled?.fatG ?? stored?.fatG),
    fibre_g: target(stored?.fiberG),
  }

  // Logged workouts and activities only. Steps are not exercise here.
  const exercise = energy ? whole(energy.activeBreakdown.workoutKcal + energy.activeBreakdown.activityKcal) : null

  const degraded = [...failed.keys()].sort()
  return {
    date,
    timezone: tz,
    updated_at: changed ? formatInTimeZone(changed, tz, "yyyy-MM-dd'T'HH:mm:ssXXX") : null,
    totals,
    targets,
    remaining: remaining(targets, totals),
    extra: { water_ml: whole(water), exercise_kcal: exercise != null && exercise > 0 ? exercise : null },
    ...(degraded.length > 0 ? { degraded } : {}),
  }
}
