import type { RoutePoint } from './route-encoding'
import { haversineDistanceKm } from './route-metrics'

/** A fix whose reported accuracy (metres) is worse than this is dropped. */
export const FIX_MAX_ACCURACY_M = 25
/** The floor of the movement threshold: standing jitter under this is not distance. */
export const FIX_MIN_MOVE_M = 5
/** The movement threshold never rises above this, however poor the accuracy. */
export const FIX_MAX_MOVE_M = 15
/** Speed-rejected fixes in a row that agree with each other before the filter re-anchors on them. */
export const FIX_RECOVERY_COUNT = 3
/** Speed-rejected fixes agree when each is within this many metres of the first. */
export const FIX_RECOVERY_AGREE_M = 25
/** A kept point whose in and out segments are both longer than this, and that turns back sharply, is a spike. */
export const SPIKE_SEGMENT_M = 30
export const SPIKE_TURN_DEG = 150

/** The fastest plausible speed (m/s) for an activity type id. Anything unlisted gets the run ceiling. */
export function speedCeilingMps(activityTypeId: string | undefined): number {
  switch (activityTypeId) {
    case 'walk':
    case 'hike':
      return 4
    case 'cycle':
      return 20
    default:
      return 8
  }
}

/** What the filter carries between fixes besides the last kept point. In memory only. */
export interface FixFilterState {
  /** Speed-rejected fixes since the last kept or movement-dropped one. */
  rejected: RoutePoint[]
}
export const initialFixFilterState: FixFilterState = { rejected: [] }

function distM(a: RoutePoint, b: RoutePoint): number {
  return haversineDistanceKm(a, b) * 1000
}

/**
 * Whether the fix at the end of the recorded track is kept. Pure: a recorded track can be replayed
 * through it. `last` is the last kept point (undefined before the first), `fix.acc` its reported
 * accuracy in metres (absent in the browser preview and older records, which the other rules judge).
 * A fix with no accuracy is judged by movement and speed alone.
 */
export function filterFix(
  last: RoutePoint | undefined,
  state: FixFilterState,
  fix: RoutePoint,
  ceilingMps: number,
): { keep: boolean; state: FixFilterState } {
  const acc = fix.acc
  // Accuracy gate, and with it the settled start: nothing is kept until a fix is this good.
  if (acc !== undefined && acc > FIX_MAX_ACCURACY_M) return { keep: false, state }
  if (!last) return { keep: true, state: initialFixFilterState }
  if (!(fix.t > last.t)) return { keep: false, state }
  const metres = distM(last, fix)
  if (metres / ((fix.t - last.t) / 1000) > ceilingMps) {
    // Too fast to walk. Held back, unless three in a row agree: then the jump was real.
    const first = state.rejected[0]
    const rejected = first && distM(first, fix) > FIX_RECOVERY_AGREE_M ? [fix] : [...state.rejected, fix]
    if (rejected.length >= FIX_RECOVERY_COUNT) return { keep: true, state: initialFixFilterState }
    return { keep: false, state: { rejected } }
  }
  if (metres < Math.max(FIX_MIN_MOVE_M, Math.min(acc ?? 0, FIX_MAX_MOVE_M))) {
    return { keep: false, state: initialFixFilterState }
  }
  return { keep: true, state: initialFixFilterState }
}

/** Replays a whole track through `filterFix`. */
export function filterTrack(points: RoutePoint[], activityTypeId?: string): RoutePoint[] {
  const ceiling = speedCeilingMps(activityTypeId)
  const kept: RoutePoint[] = []
  let state = initialFixFilterState
  for (const fix of points) {
    const result = filterFix(kept.at(-1), state, fix, ceiling)
    state = result.state
    if (result.keep) kept.push(fix)
  }
  return kept
}

/**
 * Drops there-and-back spikes: a kept point whose in and out segments are both over
 * `SPIKE_SEGMENT_M` and that turns back by more than `SPIKE_TURN_DEG`. Run at finish, where the
 * route summary is built, because only the next point shows a spike for what it was.
 */
export function removeSpikes<P extends RoutePoint>(points: P[]): P[] {
  const out: P[] = []
  for (let i = 0; i < points.length; i++) {
    const prev = out.at(-1)
    const next = points[i + 1]
    const here = points[i]
    if (prev && next && distM(prev, here) > SPIKE_SEGMENT_M && distM(here, next) > SPIKE_SEGMENT_M) {
      const lat0 = (here.lat * Math.PI) / 180
      const ax = (here.lng - prev.lng) * Math.cos(lat0), ay = here.lat - prev.lat
      const bx = (next.lng - here.lng) * Math.cos(lat0), by = next.lat - here.lat
      const turn = (Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by))))) * 180) / Math.PI
      if (turn > SPIKE_TURN_DEG) continue
    }
    out.push(here)
  }
  return out
}
