import { isNoProgramRow } from '@trainingai/shared/workout/no-program'
import { z } from 'zod'
import { dateStrMidnightInTz, shiftDateStr, toAestDay } from '@trainingai/shared/date-utils'
import { plausibleSessionActiveMin } from '@trainingai/shared/health/workout-energy'
import { displayOneRm, isBodyweightType, isEstimatedOneRm } from '@trainingai/shared/1rm'
import type { WorkoutSession } from '@trainingai/shared/types/log'
import { defineTool, rangeInput, pageInput, resolveRange, paginate, ToolInputError, MAX_SUMMARY_DAYS, type ToolContext, type ToolResult } from '../tool'
import { round } from '../group'
import { volumeReason, volumeWithholder, type LoggedLift } from '../body-weight'

/** The estimated max as the app shows it: kilograms, or a rep max for a bodyweight lift. */
export function estimatedMax(stored: number | null | undefined, exerciseType?: string | null) {
  const value = isEstimatedOneRm(stored) ? displayOneRm(stored, exerciseType).value : null
  return isBodyweightType(exerciseType)
    ? { estimated_rep_max_reps: value }
    : { estimated_one_rep_max_kg: value }
}

export const loggedLift = (e: WorkoutSession['exercises'][number]): LoggedLift =>
  ({ exercise: e.exerciseName, type: e.exerciseType, volume: e.volume, sets: e.sets })

function summary(w: WorkoutSession, { tz }: ToolContext, isWithheld: (lift: LoggedLift) => boolean) {
  const withheld = w.exercises.some(e => isWithheld(loggedLift(e)))
  const minutes = plausibleSessionActiveMin(w.startedAt, w.completedAt, w.pausedSec)
  return {
    id: w.id,
    // Two different days for a workout that crosses midnight; the app counts it as trained on the second.
    started_date: toAestDay(w.startedAt, tz),
    finished_date: w.completedAt ? toAestDay(w.completedAt, tz) : null,
    started_at: w.startedAt,
    name: w.sessionName,
    duration_minutes: minutes === null ? null : Math.round(minutes),
    finished: !!w.completedAt,
    volume_kg: withheld ? null : round(w.exercises.reduce((sum, e) => sum + (e.volume ?? 0), 0)),
    session_rpe: w.sessionRpe ?? null,
    // #5102: the stored marker is ours, not a phase of anything.
    phase: isNoProgramRow(w) ? 'no program' : w.phaseType ?? null,
    deload: w.isEarlyDeload || w.phaseType === 'deload' || w.intensityMode === 'deload',
  }
}

export const workoutsTool = defineTool({
  name: 'workouts',
  area: 'training',
  description: [
    'Finished strength workouts, newest first, with the exercises in each. from and to are start days; the app',
    'counts a workout as trained on finished_date. Give id (from a listed workout)',
    'to get one in full, with every set. A bodyweight exercise\'s weight_kg is the load added to body weight.',
  ].join(' '),
  input: z.object({ id: z.string().uuid().optional(), ...rangeInput, ...pageInput }).strict(),
  async run(ctx, args): Promise<ToolResult> {
    const isWithheld = await volumeWithholder(ctx)
    if (args.id) {
      const w = await ctx.repo.getWorkoutSessionDetail(ctx.userId, args.id)
      if (!w) throw new ToolInputError('No workout with that id.')
      return {
        data: {
          workout: {
            ...summary(w, ctx, isWithheld),
            exercises: w.exercises.map(e => ({
              exercise: e.exerciseName,
              type: e.exerciseType ?? 'weighted',
              ...estimatedMax(e.estimated1rm, e.exerciseType),
              volume_kg: isWithheld(loggedLift(e)) ? null : e.volume ?? null,
              sets: e.sets.map(s => ({
                set_number: s.setNumber,
                weight_kg: s.weightKg,
                reps: s.reps,
                rpe: s.rpe ?? null,
                // The picker's pre-filled prediction, left untouched: not a rating the person gave.
                rpe_is_the_apps_prediction: s.rpe == null ? null : s.rpeSource === 'expected',
              })),
            })),
          },
        },
        rows: 1,
        reasons: { ...volumeReason(ctx), phase: 'not part of a phased program', estimated_one_rep_max_kg: 'no estimate for this entry, as on a deload', estimated_rep_max_reps: 'no estimate for this entry, as on a deload', duration_minutes: 'no usable finish time' },
      }
    }

    const { from, to } = resolveRange(ctx, args, { defaultDays: MAX_SUMMARY_DAYS, maxDays: MAX_SUMMARY_DAYS })
    const end = dateStrMidnightInTz(shiftDateStr(to, 1), ctx.tz)
    // Volumes only, to page across years without loading every set. Finished workouts only, the
    // same ones `training_summary` counts.
    const all = (await ctx.repo.getSessionVolumesFrom(ctx.userId, dateStrMidnightInTz(from, ctx.tz)))
      .filter(s => s.startedAt < end && s.completedAt)
      .reverse()
    const { items, page } = paginate(all, args, 40, 15)
    const wanted = new Set(items.map(s => s.id))
    const full = items.length
      ? await ctx.repo.getWorkoutSessionsFrom(ctx.userId, items[items.length - 1].startedAt, new Date(items[0].startedAt.getTime() + 1))
      : []
    const workouts = full.filter(w => wanted.has(w.id)).reverse().map(w => ({
      ...summary(w, ctx, isWithheld),
      exercises: w.exercises.map(e => ({ exercise: e.exerciseName, sets: e.sets.length })),
    }))
    return {
      data: { from, to, workouts, page },
      rows: workouts.length,
      reasons: { ...volumeReason(ctx), phase: 'not part of a phased program', duration_minutes: 'no usable finish time' },
    }
  },
})
