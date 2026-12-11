// Order statistics, once. Domain-neutral on purpose: health, workout and device code all need a
// median, and a copy in each is how they drift (LA-148 found six, one of which disagreed).
//
// The definitions here are the numpy ones, and both return `null` on an empty list rather than a
// number. That is the load-bearing part: the copy this module replaced in `health/hr-smoothing.ts`
// returned **0** for an empty list, and a zero bpm is a plausible-looking value rather than an
// obvious absence — which is exactly how a missing measurement becomes a displayed one.

/** Average of the two middle values on an even count. Empty → null. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Linear-interpolated quantile, `q` in 0..1. Empty → null. */
export function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const idx = (s.length - 1) * q
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  return s[lo] + (s[hi] - s[lo]) * (idx - lo)
}

/**
 * The "is this value strange?" band: median, and the interquartile range widened by `multiplier`
 * IQRs on each side (`p25 − k·IQR`, `p75 + k·IQR`). Empty → null.
 *
 * Median and IQR rather than mean and sd because the distributions it judges are bounded and
 * skewed, and one bad day must not widen the band that judges the next. Shared by the sleep and
 * readiness verdicts so the two outlier rules cannot drift into two definitions of one band.
 */
export function iqrBand(values: number[], multiplier: number): { median: number; low: number; high: number } | null {
  const p25 = quantile(values, 0.25)
  const p75 = quantile(values, 0.75)
  const mid = median(values)
  if (p25 === null || p75 === null || mid === null) return null
  const iqr = p75 - p25
  return { median: mid, low: p25 - multiplier * iqr, high: p75 + multiplier * iqr }
}

/**
 * The LOWER of the two middle values on an even count — `torch.median`'s definition, and an
 * actually-observed value rather than one invented between two. Empty → null.
 *
 * Not a lesser `median`, and not a copy that drifted: callers want exactly this and each
 * has a reason (LA-151). `lib/oura-models/daily-baselines.ts` mirrors an external model whose goldens
 * pin it (as `cumulative-stress.ts` did until #2860 retired it) — 46.923 over 14 symmetric values only comes out
 * of the lower middle. (A third, the step-counter export console, was retired in #2862.)
 *
 * **Use `median` unless you can say which of those two reasons applies.** Where the number is a
 * summary rather than an observation, the average of the middles is the one you want.
 */
export function lowerMedian(values: number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  return s[Math.floor((s.length - 1) / 2)]
}

/** Arithmetic mean. Empty → null (never 0 or NaN: a missing measurement must not become a number). */
export function mean(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
}

/** Piecewise-linear interpolation over ascending `[x, y]` anchors, clamped to the first and last y at both ends. */
export function interp(x: number, pts: readonly (readonly [number, number])[]): number {
  if (x <= pts[0][0]) return pts[0][1]
  const last = pts[pts.length - 1]
  if (x >= last[0]) return last[1]
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]
    const [x1, y1] = pts[i]
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
  }
  return last[1]
}

/** Round to `places` decimal places (half away from zero for positives, like `Math.round`). */
export function roundTo(n: number, places: number): number {
  const f = 10 ** places
  return Math.round(n * f) / f
}

/** Bound `n` to `lo..hi`. */
export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}
