// Scores relative to the best rep in the clip (plan section 5.4).
//
// An absolute form score needs calibration for limb proportions and camera angle, and any fixed
// threshold is wrong for most bodies. So a rep is only ever compared with the best rep of the SAME
// clip, by the same lifter: never with a standard. The best rep scores 100.
//
// The best rep is the one with the longest range; a tie goes to the narrower path, then the earlier
// rep. With fewer than two readable reps there is nothing to compare, so nothing is scored.
//
// Labels say how a rep differs from the best one in plain words. They never say good, bad, safe,
// risky, or anything about injury: the numbers describe movement, not health.

export interface RepMeasure {
  rangePx: number
  /** Time from leaving the bottom to being back at it. */
  durationMs: number
  /** Side-to-side width of the bar path in pixels, null when there is no path to read. */
  driftPx: number | null
}

export interface RepScore {
  /** 0..100. Range of motion against the best rep's. */
  range: number
  /** 0..100. How close the pace is to the best rep's pace, slower or faster. */
  tempo: number
  /** 0..100. Path width against the best rep's, or null when either has no path. */
  path: number | null
  /** The mean of the scores that exist, rounded. */
  overall: number
  isBest: boolean
  labels: { range: string; tempo: string; path: string | null }
}

export interface RelativeScores {
  /** Index into the measures passed in, or null when fewer than two reps were readable. */
  bestIndex: number | null
  compared: boolean
  /** One entry per measure; null for an unreadable rep, and for every rep when nothing compared. */
  scores: (RepScore | null)[]
}

/** Within this share, two ranges or two paces are described as the same. */
const SAME_RANGE_TOLERANCE = 0.03
const SAME_PACE_TOLERANCE = 0.05
/** Path widths are compared with this much slack, as a share of the best rep's range, so two almost
 *  straight paths are not a ratio of two tiny numbers. */
const PATH_SLACK_OF_RANGE = 0.02
const SAME_PATH_SCORE = 95

const pct = (n: number) => Math.round(n * 100)
const clampScore = (n: number) => Math.max(0, Math.min(100, Math.round(n)))

function chooseBest(measures: (RepMeasure | null)[]): number | null {
  let best: number | null = null
  measures.forEach((m, i) => {
    if (m == null) return
    if (best == null) {
      best = i
      return
    }
    const b = measures[best] as RepMeasure
    if (m.rangePx > b.rangePx + 1e-9) best = i
    else if (Math.abs(m.rangePx - b.rangePx) <= 1e-9) {
      const narrower = m.driftPx != null && (b.driftPx == null || m.driftPx < b.driftPx)
      if (narrower) best = i
    }
  })
  return best
}

export function scoreAgainstBest(measures: (RepMeasure | null)[]): RelativeScores {
  const readable = measures.filter(m => m != null).length
  const none: RelativeScores = { bestIndex: null, compared: false, scores: measures.map(() => null) }
  if (readable < 2) return none
  const bestIndex = chooseBest(measures)
  if (bestIndex == null) return none
  const best = measures[bestIndex] as RepMeasure
  if (!(best.rangePx > 0) || !(best.durationMs > 0)) return none
  const slack = PATH_SLACK_OF_RANGE * best.rangePx

  const scores = measures.map((m, i): RepScore | null => {
    if (m == null) return null
    const rangeRatio = Math.min(1, m.rangePx / best.rangePx)
    const range = clampScore(100 * rangeRatio)
    const paceGap = (m.durationMs - best.durationMs) / best.durationMs
    const tempo = clampScore(100 * (1 - Math.abs(paceGap)))
    const hasPath = m.driftPx != null && best.driftPx != null
    const pathRatio = hasPath ? Math.min(1, ((best.driftPx as number) + slack) / ((m.driftPx as number) + slack)) : null
    const path = pathRatio == null ? null : clampScore(100 * pathRatio)

    const present = [range, tempo, ...(path == null ? [] : [path])]
    const overall = Math.round(present.reduce((a, b) => a + b, 0) / present.length)

    const rangeLabel =
      1 - rangeRatio <= SAME_RANGE_TOLERANCE
        ? 'Same range as your best rep'
        : `${pct(1 - rangeRatio)}% shorter range than your best rep`
    const tempoLabel =
      Math.abs(paceGap) <= SAME_PACE_TOLERANCE
        ? 'Same pace as your best rep'
        : paceGap > 0
          ? `${pct(paceGap)}% slower than your best rep`
          : `${pct(-paceGap)}% faster than your best rep`
    const pathLabel =
      path == null
        ? null
        : path >= SAME_PATH_SCORE || (m.driftPx as number) - (best.driftPx as number) <= slack
          ? 'Same path as your best rep'
          : `Path ${pct(1 / (pathRatio as number) - 1)}% wider than your best rep`

    return {
      range,
      tempo,
      path,
      overall,
      isBest: i === bestIndex,
      labels: { range: rangeLabel, tempo: tempoLabel, path: pathLabel },
    }
  })

  return { bestIndex, compared: true, scores }
}
