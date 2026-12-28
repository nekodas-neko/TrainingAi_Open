// Robust observed heart-rate profile — the real min / max / average HR from recorded
// data, NOT a single reading. A lone spike (a stray 200 bpm from a motion artefact or a
// bad PPG read) must never set the max, so the "max" is corroboration-gated: it's the
// value the HR has actually reached at least CORROBORATION times. Same idea for the min.
// This gives an honest "current max HR recorded" to compare against the age-estimated max
// and to express live effort as a % of.

export interface ObservedHrProfile {
  /** Set only when two local days in the window went above the expected maximum, so nothing was left
   *  out of `max`. A shorter window inside this one must not leave anything out either (#5236). */
  aboveExpectedVouched?: true
  /** Corroboration-gated observed min (bpm), or null if too little data. */
  min: number | null
  /** Corroboration-gated observed max (bpm) — a few stray high readings can't set it. */
  max: number | null
  /** Mean of the plausible readings (bpm), or null. */
  avg: number | null
  /** Count of plausible readings that fed the profile. */
  sampleCount: number
  /** True once there's enough data for the min/max to be trustworthy. */
  isReliable: boolean
  /**
   * Readings discarded as physiologically impossible (outside the plausible band) — a
   * genuine fault signal: a healthy sensor produces none of these.
   *
   * This replaces `spikesRejected`, which counted plausible readings above the reported
   * max. Because the max IS the k-th highest reading, that count is (k−1) minus any ties
   * at the max — 3 to 4 on ordinary data — whether or not a single artefact occurred. It
   * tracked k and the tie structure, not sensor faults, while the UI reported it to the
   * user as "N stray high readings ignored".
   */
  outOfBandRejected: number
  /**
   * The single highest plausible reading, before corroboration. Null under the same
   * conditions as `max`. The gap between this and `max` is the honest read on how spiky
   * the top of the data is — an interpretation left to the caller rather than compressed
   * into a count that needed an invented threshold to mean anything.
   */
  highestPlausible: number | null
}

// A physiologically plausible HR band; readings outside it are sensor errors and dropped
// before anything else (a 0 or a 300 is never a real human HR).
export const PLAUSIBLE_MIN_BPM = 30
export const PLAUSIBLE_MAX_BPM = 220
// The max must have been reached at least this many times — tolerates up to
// (CORROBORATION − 1) false-positive spikes without inflating the max.
export const CORROBORATION = 5
// #5236: this many local days must go above the expected maximum before any reading above it counts.
export const DAYS_TO_VOUCH = 2
// Below this many plausible readings the profile is shown but flagged not-yet-reliable.
export const MIN_RELIABLE_SAMPLES = 60

/** The profile of nothing — what an empty reading set, and any read that failed, resolves to.
 *  Exported so a caller degrading a failed query says "no data" in the same words the computation
 *  does, rather than hand-writing a seventh field and drifting. */
export const EMPTY_OBSERVED_HR: ObservedHrProfile = {
  min: null, max: null, avg: null, sampleCount: 0, isReliable: false,
  outOfBandRejected: 0, highestPlausible: null,
}

export interface ObservedHrOptions {
  corroboration?: number
  minReliableSamples?: number
}

/** Compute a robust observed HR profile from a set of bpm readings. Pure — pass any
 *  readings (Oura 5-min series, workout HR, live samples). Never throws. */
export function computeObservedHr(bpms: readonly number[], opts?: ObservedHrOptions): ObservedHrProfile {
  const k = Math.max(1, opts?.corroboration ?? CORROBORATION)
  const minSamples = opts?.minReliableSamples ?? MIN_RELIABLE_SAMPLES

  const plausible = bpms.filter((b) => Number.isFinite(b) && b >= PLAUSIBLE_MIN_BPM && b <= PLAUSIBLE_MAX_BPM)
  const sampleCount = plausible.length
  const outOfBandRejected = bpms.length - sampleCount
  if (sampleCount === 0) {
    return { ...EMPTY_OBSERVED_HR, outOfBandRejected: bpms.length }
  }

  const avg = Math.round(plausible.reduce((a, b) => a + b, 0) / sampleCount)

  // Not enough readings to corroborate a max/min — report the average only.
  if (sampleCount < k) {
    return { min: null, max: null, avg, sampleCount, isReliable: false, outOfBandRejected, highestPlausible: null }
  }

  // The k-th highest, NOT the k-th distinct value: heart rate varies continuously and
  // never repeats a bpm exactly, so requiring k identical readings would never trigger.
  // An order statistic needs no equality and no tolerance band — it just means "at least
  // k readings reached this level". The cost is that the reported max sits a few bpm below
  // the true peak (~3-5 on 5-min ring bins, ~2 on 1 Hz strap data), which errs in the safe
  // direction: a slightly low ceiling makes efforts read harder, never easier.
  //
  // RV-83's sibling (RV-64) — three order statistics do not need the whole series ordered, so
  // this keeps two k-element windows in one pass instead of sorting all of `plausible`. `topK`
  // ends up holding the k largest ASCENDING, so `topK[0]` is the k-th highest and `topK[k-1]`
  // the highest; `bottomK` holds the k smallest DESCENDING, so `bottomK[0]` is the k-th lowest.
  //
  // Worth a comment because the win is bigger than it looks and the reason is the caller, not
  // the loop: `resolveHrProfile` runs this over the owner's full 90-day window — 130,580 rows —
  // and `live-hr-chart.tsx` remounts once per rest period, so a 5x4 workout pays it ~20 times.
  // Measured on that row count: 60.8 ms -> 30.4 ms, identical output.
  const topK: number[] = []
  const bottomK: number[] = []
  for (const bpm of plausible) {
    if (topK.length < k) { topK.push(bpm); topK.sort((a, b) => a - b) }
    else if (bpm > topK[0]) { topK[0] = bpm; topK.sort((a, b) => a - b) }

    if (bottomK.length < k) { bottomK.push(bpm); bottomK.sort((a, b) => b - a) }
    else if (bpm < bottomK[0]) { bottomK[0] = bpm; bottomK.sort((a, b) => b - a) }
  }
  const max = topK[0]
  const min = bottomK[0]

  return {
    min,
    max,
    avg,
    sampleCount,
    isReliable: sampleCount >= minSamples,
    outOfBandRejected,
    highestPlausible: topK[k - 1],
  }
}

/** How many readings had one bpm value. `day` is the user's local date, needed only on entries above
 *  `expectedMax`; the same bpm may appear in several entries. */
export type HrCount = readonly [bpm: number, count: number, day?: string | null]

export interface ObservedHrCountOptions extends ObservedHrOptions {
  /** The age-estimated maximum. When given, the two-day rule below applies to `max`. */
  expectedMax?: number
}

/**
 * The same profile as `computeObservedHr`, read off a count per bpm instead of the readings (#3774).
 *
 * Heart rate is stored as a whole number, so a count per bpm value holds everything the profile
 * reads: the count and the sum fold by addition, and a k-th highest or lowest reading "with
 * multiplicity" is found by walking the counts from one end until k readings have been passed. That
 * makes the profile of two disjoint sets of readings exactly the profile of their summed counts,
 * which is what lets the server keep the closed part of a window and add only today's readings to it.
 *
 * `counts` may hold out-of-band values; they are counted as rejected, as the readings would be.
 * Held to `computeObservedHr` by `observed-hr-histogram.test.ts`.
 *
 * **The one rule #5236 adds, only here.** A reading above `expectedMax` counts towards `max` only
 * when at least `DAYS_TO_VOUCH` local days each have the corroboration count of readings above it: a
 * false run of a few minutes corroborates itself, but not on a second day. Otherwise every reading
 * above it is left out of `max`, and of `max` alone: the count, the mean, the min and
 * `highestPlausible` are what was recorded.
 */
export function observedHrFromCounts(
  counts: Iterable<HrCount>, opts?: ObservedHrCountOptions,
): ObservedHrProfile {
  const k = Math.max(1, opts?.corroboration ?? CORROBORATION)
  const minSamples = opts?.minReliableSamples ?? MIN_RELIABLE_SAMPLES

  let total = 0
  let sampleCount = 0
  let sum = 0
  const plausible: [number, number][] = []
  const expectedMax = opts?.expectedMax ?? Infinity
  const aboveByDay = new Map<string, number>()
  for (const [bpm, count, day] of counts) {
    if (!(count > 0)) continue
    total += count
    if (!Number.isFinite(bpm) || bpm < PLAUSIBLE_MIN_BPM || bpm > PLAUSIBLE_MAX_BPM) continue
    sampleCount += count
    sum += bpm * count
    plausible.push([bpm, count])
    if (bpm > expectedMax) aboveByDay.set(day ?? '', (aboveByDay.get(day ?? '') ?? 0) + count)
  }
  const outOfBandRejected = total - sampleCount
  if (sampleCount === 0) return { ...EMPTY_OBSERVED_HR, outOfBandRejected: total }

  const avg = Math.round(sum / sampleCount)
  if (sampleCount < k) {
    return { min: null, max: null, avg, sampleCount, isReliable: false, outOfBandRejected, highestPlausible: null }
  }

  plausible.sort((a, b) => a[0] - b[0])
  const vouched = [...aboveByDay.values()].filter((n) => n >= k).length >= DAYS_TO_VOUCH
  // Sorted ascending, so what counts towards the max is everything up to `top`.
  let top = plausible.length - 1
  while (!vouched && top >= 0 && plausible[top][0] > expectedMax) top--
  /** The k-th reading passed walking from `start`, or null when there are not k that way. */
  const kthFrom = (start: number, step: 1 | -1): number | null => {
    let passed = 0
    for (let i = start; i >= 0 && i < plausible.length; i += step) {
      passed += plausible[i][1]
      if (passed >= k) return plausible[i][0]
    }
    return null
  }
  return {
    ...(vouched ? { aboveExpectedVouched: true as const } : {}),
    min: kthFrom(0, 1),
    max: kthFrom(top, -1),
    avg,
    sampleCount,
    isReliable: sampleCount >= minSamples,
    outOfBandRejected,
    highestPlausible: plausible[plausible.length - 1][0],
  }
}

export interface MaxHrResolution {
  /** The max HR to use for effort math: the observed max when reliable and higher than
   *  the estimate, else the age estimate. */
  maxUsed: number
  source: 'observed' | 'estimated'
  observedMax: number | null
  estimatedMax: number
}

/** Decide which max HR to anchor effort on. The observed max wins only when it's reliable
 *  AND at least as high as the age estimate (a low observed max just means you haven't
 *  gone hard on a monitored session yet — don't let it drag the ceiling down). */
export function resolveMaxHr(observed: ObservedHrProfile, estimatedMax: number): MaxHrResolution {
  const useObserved = observed.isReliable && observed.max != null && observed.max >= estimatedMax
  return {
    maxUsed: useObserved ? observed.max! : estimatedMax,
    source: useObserved ? 'observed' : 'estimated',
    observedMax: observed.max,
    estimatedMax,
  }
}

/** Express a heart rate as a % of the resolved max (0–100+, rounded). Null for a
 *  non-positive max. */
export function pctOfMax(bpm: number, maxHr: number): number | null {
  if (!(maxHr > 0)) return null
  return Math.round((bpm / maxHr) * 100)
}
