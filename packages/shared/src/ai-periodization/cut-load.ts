/**
 * #4289: a back-off that cuts a load must show as a cut. The plan stores a percentage, and the bar it
 * gives (`prescribedBar`) is rounded UP to the plate step, so a 5% cut could land on the same bar it
 * started from while the note still said "−5% load".
 */
import { pctUnderBar } from '@trainingai/shared/ai-periodization/lift-preference'
import { prescribedBar } from '@trainingai/shared/workout/load-rounding'

const CUT_NOTE = /^−[\d.]+% load/

export const isLoadCutNote = (note: string | undefined): boolean => note != null && CUT_NOTE.test(note)

/**
 * `pct` moved down so its bar is the plate step at or below the cut load, and `note` restated with the
 * percentage between the bar without the cut (`uncutPct`) and that one. No note when there is no cut to
 * show: a later rule undid it, or the bar is already at the smallest there is. With no basis there is no
 * bar to round or to measure against, so the row is left as it is.
 */
export function roundCutDown(input: {
  pct: number
  uncutPct: number
  note: string
  basisKg: number | null | undefined
  equipment: string[] | null | undefined
}): { pct: number; note?: string } {
  const { pct, uncutPct, note, basisKg, equipment } = input
  if (!basisKg) return { pct, note }
  if (!(pct < uncutPct)) return { pct }
  const cutPct = pctUnderBar(pct, basisKg, equipment, (basisKg * pct) / 100)
  const before = prescribedBar(basisKg, uncutPct, equipment)!
  const after = prescribedBar(basisKg, cutPct, equipment)!
  if (!(after < before)) return { pct: cutPct }
  const shown = Math.round(((before - after) / before) * 1000) / 10
  return { pct: cutPct, note: note.replace(CUT_NOTE, `−${shown}% load`) }
}
