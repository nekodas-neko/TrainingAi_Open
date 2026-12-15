import { decodeRoute } from './route-encoding'
import { haversineDistanceKm } from './route-metrics'

/**
 * Same-route repeats (#4785): runs that start and finish in the same place and have about the same length.
 * A pure function, run on the phone over the runs it already holds; nothing about a group is stored or sent.
 *
 * Two runs are the same route when their starts are within `ROUTE_ENDPOINT_TOLERANCE_M` of each other, their
 * finishes are too, and their distances differ by no more than `ROUTE_DISTANCE_TOLERANCE` of the longer one.
 * A loop (start and finish in one place) is just the case where both pairs are near each other. The order of a
 * run's ends matters: the same road run the other way round starts where the first one finished, so it is not
 * a repeat. Every run is compared with the first run of the group it would join, never with the last one added,
 * so a chain of small steps cannot drift a group across the map.
 *
 * A run with no usable route (none saved, one that does not decode, or fewer than two points) or no distance is
 * left out and counted. A group needs two runs; a run with no match is not shown as a group of one.
 */
export const ROUTE_ENDPOINT_TOLERANCE_M = 100
export const ROUTE_DISTANCE_TOLERANCE = 0.05

export interface RouteRunInput {
  key: string
  /** Local date, YYYY-MM-DD: the order of runs inside a group and the order the groups are built in. */
  date: string
  distanceKm: number | null | undefined
  routePolyline: string | null | undefined
}

export interface RouteGroup {
  /** The keys of the runs, oldest first. */
  keys: string[]
  /** The first run's distance: the group's length for a label. */
  distanceKm: number
}

export interface RouteGrouping {
  groups: RouteGroup[]
  /** Runs with no usable route or distance, left out. */
  leftOut: number
  /** Runs that had a route and matched no other run. */
  alone: number
}

interface Ends {
  start: { lat: number; lng: number }
  end: { lat: number; lng: number }
}

function endsOf(polyline: string | null | undefined): Ends | null {
  if (!polyline) return null
  let points: { lat: number; lng: number }[]
  try {
    points = decodeRoute(polyline)
  } catch {
    return null
  }
  if (points.length < 2) return null
  const start = points[0]
  const end = points[points.length - 1]
  const ok = (p: { lat: number; lng: number }) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180
  return ok(start) && ok(end) ? { start, end } : null
}

const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => haversineDistanceKm(a, b) * 1000

export function sameRoute(a: { ends: Ends; km: number }, b: { ends: Ends; km: number }): boolean {
  return (
    metres(a.ends.start, b.ends.start) <= ROUTE_ENDPOINT_TOLERANCE_M &&
    metres(a.ends.end, b.ends.end) <= ROUTE_ENDPOINT_TOLERANCE_M &&
    Math.abs(a.km - b.km) <= ROUTE_DISTANCE_TOLERANCE * Math.max(a.km, b.km)
  )
}

export function groupRouteRepeats(runs: readonly RouteRunInput[]): RouteGrouping {
  let leftOut = 0
  const usable: { key: string; date: string; ends: Ends; km: number; index: number }[] = []
  runs.forEach((run, index) => {
    const ends = endsOf(run.routePolyline)
    const km = run.distanceKm
    if (!ends || typeof km !== 'number' || !Number.isFinite(km) || km <= 0) {
      leftOut += 1
      return
    }
    usable.push({ key: run.key, date: run.date, ends, km, index })
  })
  // Oldest first, so the group's anchor is its first run, whatever order the list came in. Runs on one
  // date go by key, so the same history always groups the same way however the list was sorted.
  usable.sort((a, b) =>
    a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.key !== b.key ? (a.key < b.key ? -1 : 1) : a.index - b.index,
  )
  const clusters: (typeof usable)[] = []
  for (const run of usable) {
    const home = clusters.find((cluster) => sameRoute(cluster[0], run))
    if (home) home.push(run)
    else clusters.push([run])
  }
  const groups = clusters
    .filter((cluster) => cluster.length >= 2)
    .map((cluster) => ({
      group: { keys: cluster.map((r) => r.key), distanceKm: cluster[0].km },
      last: cluster[cluster.length - 1].date,
    }))
    // The biggest group first, then the one most recently run in.
    .sort((a, b) => b.group.keys.length - a.group.keys.length || (a.last === b.last ? 0 : a.last > b.last ? -1 : 1))
    .map((x) => x.group)
  return { groups, leftOut, alone: clusters.filter((c) => c.length === 1).length }
}
