// #5019. The figures the app works out from body weight, which a key without the Body area is not
// given. Each is withheld whole: a figure worked out another way would disagree with the app.
import { bodyweightLoadFactor } from '@trainingai/shared/workout/bodyweight-load'
import type { ToolContext } from './tool'

export const NEEDS_BODY_REASON = 'worked out from body weight, which this key does not read'

/** True when this key may not be told the volume of this lift: its volume is priced from body weight. */
export function volumeWithheld(ctx: Pick<ToolContext, 'areas'>, exercise: string, type: string | null | undefined): boolean {
  return !ctx.areas.has('body') && type === 'bodyweight' && bodyweightLoadFactor(exercise) !== null
}

/** The reason for a null `volume_kg`, for a key that can meet a withheld one. */
export function volumeReason(ctx: Pick<ToolContext, 'areas'>): { volume_kg?: string } {
  return ctx.areas.has('body') ? {} : { volume_kg: NEEDS_BODY_REASON }
}
