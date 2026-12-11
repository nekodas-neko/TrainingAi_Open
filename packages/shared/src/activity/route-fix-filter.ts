import type { RoutePoint } from './route-encoding'
import { computeTotalDistanceKm, haversineDistanceKm } from './route-metrics'

/** A fix whose reported accuracy (metres) is worse than this is dropped. */
export const FIX_MAX_ACCURACY_M = 25
/** The floor of the movement threshold: standing jitter under this is not distance. */
export const FIX_MIN_MOVE_M = 5
/** The movement threshold is this many times the fix's accuracy... */
export const FIX_MOVE_ACC_FACTOR = 2
/** ...and never rises above this, however poor the accuracy. */
export const FIX_MAX_MOVE_M = 30
/** Speed-rejected fixes in a row that agree with each other before the filter re-anchors on them. */
export const FIX_RECOVERY_COUNT = 3
/** Speed-rejected fixes agree when each is within this many metres of the first. */
export const FIX_RECOVERY_AGREE_M = 25
/** A kept point whose in and out segments are both longer than this (walking; it scales with the
 *  activity's speed ceiling), and that turns back sharply, is a spike. */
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
  if (metres < Math.max(FIX_MIN_MOVE_M, Math.min(FIX_MOVE_ACC_FACTOR * (acc ?? 0), FIX_MAX_MOVE_M))) {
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
export function removeSpikes<P extends RoutePoint>(points: P[], activityTypeId?: string): P[] {
  // A bike covers 20 m/s, so a real hairpin has long segments: past the run ceiling the threshold scales with it.
  const segmentM = SPIKE_SEGMENT_M * Math.max(1, speedCeilingMps(activityTypeId) / speedCeilingMps('run'))
  const out: P[] = []
  for (let i = 0; i < points.length; i++) {
    const prev = out.at(-1)
    const next = points[i + 1]
    const here = points[i]
    if (prev && next && distM(prev, here) > segmentM && distM(here, next) > segmentM) {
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

/** Accuracy assumed for a kept fix that reported none (the browser preview, older records). */
export const SMOOTH_DEFAULT_ACC_M = 8
/** A fix is never trusted to better than this, whatever it reports. */
export const SMOOTH_MIN_ACC_M = 3
/** Reported accuracy is a conservative radius; the fix's real error runs a fraction of it. */
export const SMOOTH_ACC_SCALE = 0.35
/** Process noise: the walker's speed wanders about this fraction of the activity's speed ceiling per root second. */
export const SMOOTH_SPEED_FRACTION = 0.5

/**
 * Smooths a kept track so its length is not the sum of every fix's noise. A constant-position
 * Kalman filter weighted by each fix's reported accuracy, run forward and then backward (a
 * Rauch-Tung-Striebel smoother), so the track is not pulled behind the walker and corners stay
 * where they are. The process noise is the activity's speed ceiling: how far a body of that kind
 * can wander between two fixes. Pure; times and elevations are kept, only lat and lng move.
 */
export function smoothTrack<P extends RoutePoint>(points: P[], activityTypeId?: string): P[] {
  const n = points.length
  if (n < 3) return points
  const lat0 = (points[0].lat * Math.PI) / 180
  const M_PER_DEG = 111_195
  const kx = M_PER_DEG * Math.cos(lat0)
  const x = points.map((p) => (p.lng - points[0].lng) * kx)
  const y = points.map((p) => (p.lat - points[0].lat) * M_PER_DEG)
  const sigmaV = speedCeilingMps(activityTypeId) * SMOOTH_SPEED_FRACTION
  const r = points.map((p) => (SMOOTH_ACC_SCALE * Math.max(p.acc ?? SMOOTH_DEFAULT_ACC_M, SMOOTH_MIN_ACC_M)) ** 2)
  // q = σv²·dt is a diffusion model: variance grows linearly with the gap, so after a gap of about 10 s or more the smoother trusts the next fix over its own track and lags behind a steady walker.
  const q = points.map((p, i) => (i === 0 ? 0 : sigmaV ** 2 * Math.max((p.t - points[i - 1].t) / 1000, 0)))
  // Both axes share one gain.
  const m = { x: new Array<number>(n), y: new Array<number>(n) }, pv = new Array<number>(n)
  m.x[0] = x[0]
  m.y[0] = y[0]
  pv[0] = r[0]
  for (let i = 1; i < n; i++) {
    const prior = pv[i - 1] + q[i]
    const dx = x[i] - m.x[i - 1], dy = y[i] - m.y[i - 1]
    const k = prior / (prior + r[i])
    m.x[i] = m.x[i - 1] + k * dx
    m.y[i] = m.y[i - 1] + k * dy
    pv[i] = (1 - k) * prior
  }
  const sx = m.x.slice(), sy = m.y.slice()
  for (let i = n - 2; i >= 0; i--) {
    const c = pv[i] / (pv[i] + q[i + 1])
    sx[i] = m.x[i] + c * (sx[i + 1] - m.x[i])
    sy[i] = m.y[i] + c * (sy[i + 1] - m.y[i])
  }
  return points.map((p, i) => ({ ...p, lat: points[0].lat + sy[i] / M_PER_DEG, lng: points[0].lng + sx[i] / kx }))
}

/**
 * The one route distance: spikes removed, then (unless `smooth` is false) the track smoothed.
 * The live readout, the saved summary and the fitness tests all measure through this.
 */
export function routePointsForDistance<P extends RoutePoint>(points: P[], activityTypeId?: string, smooth = true): P[] {
  const clean = removeSpikes(points, activityTypeId)
  return smooth ? smoothTrack(clean, activityTypeId) : clean
}
export function routeDistanceKm(points: RoutePoint[], activityTypeId?: string, smooth = true): number {
  return computeTotalDistanceKm(routePointsForDistance(points, activityTypeId, smooth))
}
