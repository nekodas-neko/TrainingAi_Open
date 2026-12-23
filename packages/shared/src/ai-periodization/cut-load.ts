/**
 * #4289: a back-off that cuts a load must show as a cut. The plan stores a percentage, and the bar it
 * gives (`prescribedBar`) is rounded UP to the plate step, so a 5% cut could land on the same bar it
 * started from while the note still said "−5% load".
 */
import { MIN_BAR_KG, prescribedBar, weightStepFor } from '@trainingai/shared/workout/load-rounding'

const CUT_NOTE = /^−[\d.]+% load/
/** A load this close under a plate step (as a share of the basis) is that step, written as a percentage. */
const ON_STEP = 0.001

export const isLoadCutNote = (note: string | undefined): boolean => note != null && CUT_NOTE.test(note)

/**
 * A cut `pct` moved down so its bar is the plate step at or below the cut load: never more than one step
 * under the bar the pct would have shown. A pct already on that bar is returned as it is, so rounding
 * twice changes nothing. With no basis there is no bar to round, and the pct is returned as it is; so it
 * is under the smallest bar, where the lift's own bar cannot move but a lower pct would cap the others.
 */
export function roundCutDown(pct: number, basisKg: number | null | undefined, equipment: string[] | null | undefined): number {
  if (!basisKg || !(pct > 0)) return pct
  const plate = weightStepFor(equipment)
  const step = Math.floor((basisKg * (pct / 100 + ON_STEP)) / plate + 1e-9) * plate
  if (step < MIN_BAR_KG || prescribedBar(basisKg, pct, equipment)! <= step) return pct
  // One decimal, rounded down, so the bar worked out from it is this step and not the one above.
  return Math.floor((step / basisKg) * 1000) / 10
}

/**
 * The cut's note with the percentage between the bar without the cut and the bar shown, or nothing when
 * the two are the same bar (a later rule undid the cut, or the bar is already the smallest there is).
 */
export function restateCutNote(note: string, barWithoutCut: number, barShown: number): string | undefined {
  if (!(barShown < barWithoutCut)) return undefined
  const shown = Math.round(((barWithoutCut - barShown) / barWithoutCut) * 1000) / 10
  return note.replace(CUT_NOTE, `−${shown}% load`)
}
