// One metric's week against the week before, as the Week in review words it. Shared by the web
// WeekMetricCard and the native Week screen so the two cannot drift (#2935).

export type DeltaCue = 'good' | 'bad' | 'same' | null

export interface WeekDeltaOptions {
  /** Appended to the amount with no space: `2.0h`, `3m`. */
  unit?: string
  /** Digits after the point for both figures. */
  decimals?: number
  /**
   * Writes both the amount and the week before, in place of `decimals` and `unit`, for a figure
   * that is not a plain number (sleep as `7h 18m`). Pass values already in the unit it prints, so the
   * amount is the difference of the two as shown.
   */
  format?: (value: number) => string
  /** Whether a RISE is the good direction. Stress is the one that is not. */
  higherIsBetter?: boolean
}

/**
 * The caption under a metric's headline: an arrow and the amount, then the week before. Flat only
 * at an exact zero — a change that rounds to zero at `decimals` still prints its arrow, as the web
 * always has. `cue` is the direction as good or bad (null with nothing to compare, `same` when flat);
 * callers colour it, and the words and arrow carry the meaning on their own.
 */
export function weekDelta(
  week: number | null,
  priorWeek: number | null,
  { unit = '', decimals = 0, format, higherIsBetter = true }: WeekDeltaOptions = {},
): { text: string; cue: DeltaCue } {
  if (week == null || priorWeek == null) {
    // This week first: a tile with nothing of its own says so, whether or not an earlier week exists.
    return { text: week == null ? 'Not measured that week' : 'No week before this one', cue: null }
  }
  const change = week - priorWeek
  const rose = change > 0
  const against = format ? format(priorWeek) : priorWeek.toFixed(decimals)
  if (Math.abs(change) < Number.EPSILON) return { text: `Level with ${against}`, cue: 'same' }
  return {
    text: `${rose ? '↑' : '↓'} ${format ? format(Math.abs(change)) : `${Math.abs(change).toFixed(decimals)}${unit}`} on ${against}`,
    cue: rose === higherIsBetter ? 'good' : 'bad',
  }
}
