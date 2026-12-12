import type { RoutePoint } from './route-encoding'
import { simplifyRoute, encodeRoute } from './route-encoding'
import {
  computeTotalDistanceKm,
  computeSplits,
  computeBestEfforts,
  computePaceSeries,
  computeElevationChange,
  computeElevationProfile,
  computeAvgPaceSecPerKm,
  type PausedRange,
  type Split,
  type PacePoint,
  type ElevationPoint,
} from './route-metrics'
import { routePointsForDistance } from './route-fix-filter'
import { MAX_PACE_SEC_PER_KM } from '../validation/plausibility'

export const ROUTE_SIMPLIFY_TOLERANCE_M = 5

/**
 * An activity's average pace (s/km) as it is stored: distance over elapsed seconds, or undefined
 * when there is none (no distance, or no time) or it is slower than `MAX_PACE_SEC_PER_KM`. Slower
 * than that is not a pace (an hour per km is a standstill), and the save schema rejects it. The one
 * rule for `summariseRoute`, a guided walk's segments (#3128) and the server, which works the pace
 * out itself when a client sends none (#3120).
 */
export function averagePaceSecPerKm(distanceKm: number, elapsedSec: number): number | undefined {
  const pace = computeAvgPaceSecPerKm(distanceKm, elapsedSec)
  return pace != null && pace > 0 && pace <= MAX_PACE_SEC_PER_KM ? pace : undefined
}

export interface RouteSummary {
  distanceKm: number
  routePolyline: string
  splits: Split[]
  bestEfforts: Record<string, number>
  paceSeries: PacePoint[]
  avgPaceSecPerKm?: number
  elevationGainM: number
  elevationLossM: number
  elevationProfile: ElevationPoint[]
}

/**
 * The fixes recorded up to an activity's end (#3674). A guided walk ends at its plan's end, but the
 * finish runs from the screen's timer, which does not fire with the phone locked, while the location
 * task keeps delivering fixes. Without this, the walk home after the end is counted in the walk's
 * distance against the walk's own duration, so its pace reads too fast. Both apps' guided walks
 * clip with this before anything reads the route.
 */
export function routeUntil<P extends RoutePoint>(points: P[], endMs: number): P[] {
  const last = points.at(-1)
  return last === undefined || last.t <= endMs ? points : points.filter(point => point.t <= endMs)
}

/**
 * The route fields an activity log saves, from the raw GPS points. One builder for the current
 * app's activity screen, its guided walk and TrainingAi Preview (#2845), which used to each spell
 * the same nine fields out by hand.
 *
 * `paceElapsedSec` is the denominator of the average pace: the activity's active (unpaused) seconds,
 * the same time its saved duration counts. It is required because the obvious default, the span
 * from the first GPS fix to the last, keeps running through a pause and so counted the paused
 * minutes as running ones (#3092). Splits and the pace series take the pauses out of fix time when
 * `options.pausedRanges` gives them.
 *
 * `options.smooth` defaults to true; the older web app passes false. `options.pausedRanges` are the
 * activity's pauses: splits and the pace series count moving time only (#4253).
 *
 * Null with fewer than two points: one fix is a position, not a route.
 *
 * A pace slower than `MAX_PACE_SEC_PER_KM` never reaches the save schema, which rejects it. A 30 s
 * bucket or a split that spans a pause, or a stop at a crossing, covers a few metres and reads as
 * hours per km; one such value used to make the whole activity unsaveable (#3093 review). Splits
 * that slow are left out (every display keys a split by its km), pace-series buckets are clamped to
 * the cap, and an average that slow (a walk that lost GPS for most of its time) is left out.
 */
export function summariseRoute(
  recorded: RoutePoint[],
  paceElapsedSec: number,
  options: { activityTypeId?: string; smooth?: boolean; pausedRanges?: PausedRange[] } = {},
): RouteSummary | null {
  // There-and-back spikes the live filter could not yet see are dropped here, where the whole track
  // is known, and the track is smoothed (`smooth: false` for the older web app, which has no fix
  // accuracy to weight it by). Distance, splits, pace and the saved row all read these points.
  const points = routePointsForDistance(recorded, options.activityTypeId, options.smooth ?? true)
  if (points.length < 2) return null
  const distanceKm = computeTotalDistanceKm(points)
  const { gainM, lossM } = computeElevationChange(points)
  return {
    distanceKm: Math.round(distanceKm * 100) / 100,
    routePolyline: encodeRoute(simplifyRoute(points, ROUTE_SIMPLIFY_TOLERANCE_M)),
    splits: computeSplits(points, options.pausedRanges).filter(split => split.paceSec <= MAX_PACE_SEC_PER_KM),
    bestEfforts: computeBestEfforts(points),
    // Clamped, not dropped: the route map's scrub marker and HR-zone colours turn the series back
    // into distance bucket by bucket, so a missing bucket would count the pause at running pace.
    paceSeries: computePaceSeries(points, undefined, options.pausedRanges).map(point => ({
      ...point,
      paceSec: Math.min(point.paceSec, MAX_PACE_SEC_PER_KM),
    })),
    avgPaceSecPerKm: averagePaceSecPerKm(distanceKm, paceElapsedSec),
    elevationGainM: gainM,
    elevationLossM: lossM,
    elevationProfile: computeElevationProfile(points),
  }
}
