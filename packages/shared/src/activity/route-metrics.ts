import type { RoutePoint } from './route-encoding'
import { MAX_PACE_SEC_PER_KM } from '../validation/plausibility'

const EARTH_RADIUS_KM = 6371

/** Great-circle distance between two points in kilometers. Takes any lat/lng pair — only those
 *  two fields are used — so callers with a plain `{lat, lng}` (no timestamp/elevation) work too. */
export function haversineDistanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const lat1 = (a.lat * Math.PI) / 180
  const lat2 = (b.lat * Math.PI) / 180
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h))
}

/** Cumulative distance (km) at each point, starting at 0. */
function cumulativeDistancesKm(points: RoutePoint[]): number[] {
  const cum = [0]
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + haversineDistanceKm(points[i - 1], points[i]))
  }
  return cum
}

/** Total route distance in kilometers. */
export function computeTotalDistanceKm(points: RoutePoint[]): number {
  if (points.length < 2) return 0
  const cum = cumulativeDistancesKm(points)
  return cum[cum.length - 1]
}

export interface Split {
  km: number
  paceSec: number
}

/** A stretch of wall-clock time an activity was paused (epoch ms). */
export interface PausedRange {
  startMs: number
  endMs: number
}

/** Milliseconds of `ranges` that fall at or before `t`. */
function pausedMsBefore(t: number, ranges: PausedRange[]): number {
  let paused = 0
  for (const range of ranges) {
    if (t > range.startMs) paused += Math.min(t, range.endMs) - range.startMs
  }
  return paused
}

/** Each point's time with every pause before it taken out, in ms. Fixes are dropped while paused,
 *  so the first fix after Resume carries the whole pause in its raw timestamp (#4253). */
function activeTimesMs(points: RoutePoint[], ranges: PausedRange[]): number[] {
  return points.map(point => point.t - pausedMsBefore(point.t, ranges))
}

/** Per-completed-km pace, computed from cumulative distance crossing each km boundary. The crossing
 *  time is interpolated along the leg that crosses it, so a leg longer than a km (a GPS gap) yields
 *  one split per km at the leg's own pace, and any pause in `pausedRanges` is not part of a split. */
export function computeSplits(points: RoutePoint[], pausedRanges: PausedRange[] = []): Split[] {
  if (points.length < 2) return []

  const active = activeTimesMs(points, pausedRanges)
  const splits: Split[] = []
  let cumDist = 0
  let splitStartActive = active[0]
  let nextSplitKm = 1

  for (let i = 1; i < points.length; i++) {
    const legKm = haversineDistanceKm(points[i - 1], points[i])
    const prevDist = cumDist
    cumDist += legKm
    while (cumDist >= nextSplitKm) {
      const frac = (nextSplitKm - prevDist) / legKm
      const crossActive = active[i - 1] + frac * (active[i] - active[i - 1])
      splits.push({ km: nextSplitKm, paceSec: Math.round((crossActive - splitStartActive) / 1000) })
      splitStartActive = crossActive
      nextSplitKm += 1
    }
  }

  return splits
}

const BEST_EFFORT_DISTANCES_KM: { key: string; km: number }[] = [
  { key: '1km', km: 1 },
  { key: '5km', km: 5 },
]

/** Fastest pace (sec/km) sustained over each of `BEST_EFFORT_DISTANCES_KM`, via sliding window. */
export function computeBestEfforts(points: RoutePoint[]): Record<string, number> {
  const result: Record<string, number> = {}
  if (points.length < 2) return result

  const cum = cumulativeDistancesKm(points)
  const totalDist = cum[cum.length - 1]

  for (const { key, km } of BEST_EFFORT_DISTANCES_KM) {
    if (totalDist < km) continue

    let best = Infinity
    let j = 0
    for (let i = 0; i < points.length; i++) {
      if (j < i) j = i
      while (j < points.length && cum[j] - cum[i] < km) j++
      if (j >= points.length) break
      const timeSec = (points[j].t - points[i].t) / 1000
      const distKm = cum[j] - cum[i]
      const paceForKm = (timeSec / distKm) * km
      if (paceForKm < best) best = paceForKm
    }

    if (best !== Infinity) result[key] = Math.round(best)
  }

  return result
}

export interface PacePoint {
  tSec: number
  paceSec: number
}

/** The pace a pause is saved at in a pace series: the slowest the save schema allows, so a scrub
 *  integrating the series counts a pause as next to no distance (#3093 review). */
export const PAUSE_BUCKET_PACE_SEC = MAX_PACE_SEC_PER_KM

/** Pace bucketed every `bucketSec` seconds (default 30s) for a pace-over-time chart. Buckets are
 *  30 seconds of moving time and `tSec` stays wall-clock elapsed, which the route map's scrub reads.
 *  A pause inside a bucket is taken out of that bucket's pace and written as its own entry at the
 *  pause's weight, at `PAUSE_BUCKET_PACE_SEC`, so the series still adds up to elapsed time. */
export function computePaceSeries(points: RoutePoint[], bucketSec = 30, pausedRanges: PausedRange[] = []): PacePoint[] {
  if (points.length < 2) return []

  const cum = cumulativeDistancesKm(points)
  const active = activeTimesMs(points, pausedRanges)
  const startTime = points[0].t
  const series: PacePoint[] = []
  let bucketStartIdx = 0
  let nextBucketSec = bucketSec

  for (let i = 1; i < points.length; i++) {
    const activeElapsedSec = (active[i] - active[0]) / 1000
    if (activeElapsedSec >= nextBucketSec) {
      const distKm = cum[i] - cum[bucketStartIdx]
      const activeSec = (active[i] - active[bucketStartIdx]) / 1000
      const wallSec = (points[i].t - points[bucketStartIdx].t) / 1000
      const pauseSec = Math.max(0, wallSec - activeSec)
      const elapsedSec = (points[i].t - startTime) / 1000
      const paceSec = distKm > 0 ? Math.round(activeSec / distKm) : 0
      if (pauseSec >= 1) {
        series.push({ tSec: Math.round(elapsedSec - pauseSec), paceSec })
        series.push({ tSec: Math.round(elapsedSec), paceSec: PAUSE_BUCKET_PACE_SEC })
      } else {
        series.push({ tSec: Math.round(elapsedSec), paceSec })
      }
      bucketStartIdx = i
      nextBucketSec += bucketSec
    }
  }

  return series
}

/** A rise or fall counts only once altitude has moved this far from the last counted level. GPS
 *  altitude wanders a metre or two either way, and summing every step turned that into climbing. */
export const ELEVATION_HYSTERESIS_M = 3

/** Total elevation gain and loss in meters, ignoring points without elevation data. Altitude must
 *  move `ELEVATION_HYSTERESIS_M` from the last counted level before it counts. */
export function computeElevationChange(points: RoutePoint[]): { gainM: number; lossM: number } {
  let gain = 0
  let loss = 0
  let level: number | null = null
  for (const { ele } of points) {
    if (ele == null) continue
    if (level === null) {
      level = ele
      continue
    }
    const diff = ele - level
    if (Math.abs(diff) < ELEVATION_HYSTERESIS_M) continue
    if (diff > 0) gain += diff
    else loss += -diff
    level = ele
  }
  return { gainM: Math.round(gain), lossM: Math.round(loss) }
}

export interface ElevationPoint {
  distKm: number
  eleM: number
}

/** Elevation bucketed every `bucketKm` km (default 0.1km) for an elevation-vs-distance chart.
 *  Points without elevation data are skipped — the profile just has fewer entries, matching
 *  computeElevationChange's existing null-skipping behavior rather than fabricating a value. */
export function computeElevationProfile(points: RoutePoint[], bucketKm = 0.1): ElevationPoint[] {
  if (points.length < 2) return []

  const cum = cumulativeDistancesKm(points)
  const profile: ElevationPoint[] = []
  let nextBucketKm = 0

  for (let i = 0; i < points.length; i++) {
    const ele = points[i].ele
    if (ele == null) continue
    if (cum[i] >= nextBucketKm) {
      profile.push({ distKm: Math.round(cum[i] * 100) / 100, eleM: Math.round(ele) })
      nextBucketKm += bucketKm
    }
  }

  return profile
}

/** Average pace in seconds per km, or null if there's no distance to derive a pace from. */
export function computeAvgPaceSecPerKm(distanceKm: number, durationSec: number): number | null {
  if (distanceKm <= 0) return null
  return Math.round(durationSec / distanceKm)
}
