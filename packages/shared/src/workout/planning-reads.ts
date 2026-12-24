/**
 * #5102: what a plan is built from. An empty workout (no program) is shown as done and counts towards a
 * record, and no planned number comes from it, so every read that leads to one comes through here. The
 * unfiltered repository reads are for what was done: history, records, "last time" and "use prior data".
 * `lib/__tests__/no-program-planning-readers-5102.test.ts` lists who may call those.
 */
import type { WorkoutRepository } from '@/lib/data/repository'

const FOR_PLAN = { forPlan: true } as const

/** The records a plan may use: where an empty workout holds one, the best of the other workouts. */
export const readPlanningRecords = (
  repo: Pick<WorkoutRepository, 'listPersonalRecords'>, userId: string, exerciseNames?: readonly string[],
) => repo.listPersonalRecords(userId, { ...FOR_PLAN, exerciseNames })

/** Each lift's newest log that was part of a program. */
export const readPlanningLogs = (
  repo: Pick<WorkoutRepository, 'getLastExerciseLogsBatch'>, userId: string, exerciseNames: string[],
) => repo.getLastExerciseLogsBatch(userId, exerciseNames, undefined, FOR_PLAN)

export const readPlanningRecent1rm = (
  repo: Pick<WorkoutRepository, 'listRecent1rm'>, userId: string,
) => repo.listRecent1rm(userId, FOR_PLAN)

export const readPlanning1rmHistory = (
  repo: Pick<WorkoutRepository, 'getExercise1rmHistory'>, userId: string, exerciseNames: string[], tz: string,
) => repo.getExercise1rmHistory(userId, exerciseNames, tz, undefined, FOR_PLAN)
