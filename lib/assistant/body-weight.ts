// #5019. The figures the app works out from body weight, which a key without the Body area is not
// given. Each is withheld whole: a figure worked out another way would disagree with the app.
import { bodyweightLoadFactor } from '@trainingai/shared/workout/bodyweight-load'
import type { ToolContext } from './tool'

export const NEEDS_BODY_REASON = 'worked out from body weight, which this key does not read'

export interface LoggedLift {
  exercise: string
  /** The type read through the log's own library link, when it has one. */
  type?: string | null
  volume?: number | null
  sets: readonly { weightKg: number; reps: number }[]
}

/**
 * Whether this key may not be told the volume of a lift, because it was priced from body weight.
 *
 * A log can have no library link, and pricing goes by name whatever its case, so the type is looked
 * up both ways and either one saying bodyweight withholds. A lift no longer in the library has no
 * type at all: there the volume itself tells, since body weight makes it more than its sets add up to.
 */
export async function volumeWithholder(ctx: Pick<ToolContext, 'areas' | 'repo'>): Promise<(lift: LoggedLift) => boolean> {
  if (ctx.areas.has('body')) return () => false
  const types = new Map<string, boolean>()
  for (const { name, exerciseType } of await ctx.repo.listExerciseNameTypes()) {
    const key = name.trim().toLowerCase()
    types.set(key, types.get(key) === true || exerciseType === 'bodyweight')
  }
  return ({ exercise, type, volume, sets }) => {
    if (bodyweightLoadFactor(exercise) === null) return false
    const byName = types.get(exercise.trim().toLowerCase())
    if (type === 'bodyweight' || byName === true) return true
    if (type != null || byName === false) return false
    return (volume ?? 0) > sets.reduce((sum, s) => sum + s.weightKg * s.reps, 0) + 0.5
  }
}

/** The reason for a null `volume_kg`, for a key that can meet a withheld one. */
export function volumeReason(ctx: Pick<ToolContext, 'areas'>): { volume_kg?: string } {
  return ctx.areas.has('body') ? {} : { volume_kg: NEEDS_BODY_REASON }
}
