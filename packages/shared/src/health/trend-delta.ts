/**
 * The "vs last week" cue on a 14-day trend: today's value against the average of the first seven
 * days of the window. `values` is oldest first, as `/api/health/trends` returns it. Null when
 * the latest value is missing or the first week has none.
 */
export interface TrendDelta {
  direction: 'up' | 'down' | 'same'
  /** Size of the change, always >= 0: a whole number unless `decimals` was asked for. */
  amount: number
  /** "▲ 4 vs last week", "▼ 2 vs last week" or "— same as last week"; "▼ 0.4 g/kg vs last week" with a unit. */
  text: string
}

/**
 * `partialLastDay` is for day-total metrics (steps, water, protein, wear time): the last value is
 * today, still being added to, so 1,800 steps at 9 am against a 9,000 average would read as a drop
 * every morning. It is left out and yesterday, the last whole day, is compared with the first
 * seven days (the week before the last seven). Overnight values (HRV, resting HR) leave it off.
 *
 * `decimals` (default 0, whole numbers), `unit` (default none) and `unitSingular` (the unit for a change of exactly 1) are for a metric whose whole-number
 * change hides the signal (protein per kg, hours worn) or reads as a bare number (steps, ml). The
 * defaults give the original text exactly; only the native callers pass them.
 */
export function weekOverWeekChange(
  all: readonly (number | null | undefined)[],
  opts: { partialLastDay?: boolean; decimals?: number; unit?: string; unitSingular?: string } = {},
): TrendDelta | null {
  const values = opts.partialLastDay ? all.slice(0, -1) : all
  const today = values[values.length - 1]
  const weekAgo = values.slice(0, 7).filter((v): v is number => v != null)
  if (today == null || weekAgo.length === 0) return null
  const weekAvg = weekAgo.reduce((s, v) => s + v, 0) / weekAgo.length
  const factor = 10 ** (opts.decimals ?? 0)
  const diff = Math.round((today - weekAvg) * factor) / factor
  if (diff === 0) return { direction: 'same', amount: 0, text: '— same as last week' }
  const up = diff > 0
  const amount = Math.abs(diff)
  // With a decimal asked for, 0.96 rounds to 1 and must still read "1.0", not "1".
  const size = opts.decimals ? amount.toFixed(opts.decimals) : String(amount)
  const unit = amount === 1 && opts.unitSingular ? opts.unitSingular : opts.unit
  return {
    direction: up ? 'up' : 'down',
    amount,
    text: `${up ? '▲' : '▼'} ${size}${unit ? ` ${unit}` : ''} vs last week`,
  }
}

/**
 * Whether a change is good or bad news. A rise is good unless a lower reading is the better one
 * (resting heart rate), which swaps the two. "same" is neither.
 */
export function trendCue(direction: TrendDelta['direction'], lowerIsBetter = false): 'good' | 'bad' | 'same' {
  if (direction === 'same') return 'same'
  return (direction === 'up') !== lowerIsBetter ? 'good' : 'bad'
}
