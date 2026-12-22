// The one place an exercise log's volume is priced (#4315). The log path and the history-edit path
// both call it, so a pull-up edited later keeps the price it was logged at instead of being
// recomputed from the raw weights (0 for an unloaded bodyweight set).
import { shiftDateStr } from '@trainingai/shared/date-utils'
import { bodyweightSetLoadKg } from '@trainingai/shared/workout/bodyweight-load'
import { computeSetAggregates } from '@trainingai/shared/workout/set-aggregates'
import type { WorkoutRepository } from '@/lib/data/repository'

/**
 * The latest weigh-in at or before `isoDate` (YYYY-MM-DD, the log's local day), looking back 90 days.
 * `listBodyMetrics` returns newest first, so `find` takes the most recent one.
 */
export async function bodyweightKgAtOrBefore(
  repo: Pick<WorkoutRepository, 'listBodyMetrics'>, userId: string, isoDate: string,
): Promise<number | null> {
  const metrics = await repo.listBodyMetrics(userId, shiftDateStr(isoDate, -90), isoDate)
  return metrics.find(m => m.weightKg != null && m.weightKg > 0)?.weightKg ?? null
}

/**
 * Volume and average reps for one exercise log. A bodyweight type is priced at body mass × the
 * movement's factor plus the added load (never below zero, so assistance cannot go negative); any
 * other type at the raw weights. `loggedDate` is the log's local day as YYYY-MM-DD.
 */
export async function priceExerciseVolume(
  repo: Pick<WorkoutRepository, 'listBodyMetrics'>,
  input: { userId: string; exerciseName: string; exerciseType: string | null | undefined; weights: number[]; reps: number[]; loggedDate: string },
): Promise<{ volume: number; avgReps: number }> {
  const { userId, exerciseName, exerciseType, weights, reps, loggedDate } = input
  if (exerciseType !== 'bodyweight') return computeSetAggregates(weights, reps)
  const bodyweightKg = await bodyweightKgAtOrBefore(repo, userId, loggedDate.replace(/\//g, '-'))
  return computeSetAggregates(weights.map(w => bodyweightSetLoadKg(exerciseName, bodyweightKg, w)), reps)
}
