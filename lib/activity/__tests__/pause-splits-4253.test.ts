// #4253. A pause is not running time: the first fix after Resume carried the whole pause, so a km
// with a pause in it saved a split far slower than the run, and a leg longer than a km (a GPS gap)
// made one bogus split instead of one per km. The route map's scrub reads the pace series back into
// distance, so it still has to add up to elapsed time.
import { describe, expect, it } from 'vitest'
import { computePaceSeries, computeSplits, computeTotalDistanceKm } from '@trainingai/shared/activity/route-metrics'
import { summariseRoute } from '@trainingai/shared/activity/route-summary'
import { estimateDistanceKmAtTime } from '@trainingai/shared/activity/scrub'
import type { RoutePoint } from '@trainingai/shared/activity/route-encoding'

// Local midday, clear of any date boundary.
const t0 = Date.parse('2026-10-12T12:00:00+10:00')
const M_PER_DEG = 111_195
const lat = (km: number) => -27.47 + (km * 1000) / M_PER_DEG

/** A fix every 2 s at `paceSec` s/km along a line; each pause adds its seconds to the clock from
 *  the first fix after it, as a recording does (fixes are dropped while paused). */
function run(km: number, paceSec: number, pauses: { atKm: number; sec: number }[] = []) {
  const points: RoutePoint[] = []
  const ranges: { startMs: number; endMs: number }[] = []
  let offsetMs = 0
  const pending = [...pauses]
  const fixes = Math.round((km * paceSec) / 2)
  for (let i = 0; i <= fixes; i++) {
    const dist = (i * 2) / paceSec
    if (pending.length && dist >= pending[0].atKm) {
      const { sec } = pending.shift()!
      const startMs = t0 + (i - 1) * 2000 + offsetMs + 1000
      ranges.push({ startMs, endMs: startMs + sec * 1000 })
      offsetMs += sec * 1000
    }
    points.push({ lat: lat(dist), lng: 153.02, t: t0 + i * 2000 + offsetMs })
  }
  return { points, ranges }
}

describe('splits leave the pause out (#4253)', () => {
  it('a 5:00/km run with a 3-minute pause inside km 3 keeps km 3 near 5:00', () => {
    const { points, ranges } = run(5.05, 300, [{ atKm: 2.5, sec: 180 }])
    const withPause = computeSplits(points, ranges)
    expect(withPause).toHaveLength(5)
    for (const split of withPause) expect(Math.abs(split.paceSec - 300)).toBeLessThanOrEqual(3)
    // What it used to save.
    expect(computeSplits(points)[2].paceSec).toBeGreaterThan(470)
  })

  it('a run with no pause is unchanged by the ranges argument', () => {
    const { points } = run(3.05, 300)
    expect(computeSplits(points, [])).toEqual(computeSplits(points))
    for (const split of computeSplits(points)) expect(Math.abs(split.paceSec - 300)).toBeLessThanOrEqual(2)
  })

  it('summariseRoute takes the pause out of splits and pace series, and the series still adds up', () => {
    const { points, ranges } = run(3.05, 300, [{ atKm: 1.5, sec: 180 }])
    const summary = summariseRoute(points, 900, { pausedRanges: ranges })!
    for (const split of summary.splits) expect(Math.abs(split.paceSec - 300)).toBeLessThanOrEqual(5)
    const moving = summary.paceSeries.filter(p => p.paceSec < 600)
    for (const bucket of moving) expect(Math.abs(bucket.paceSec - 300)).toBeLessThanOrEqual(10)
    const endSec = (points.at(-1)!.t - points[0].t) / 1000
    expect(estimateDistanceKmAtTime(summary.paceSeries, endSec)).toBeCloseTo(computeTotalDistanceKm(points), 1)
  })

  it('pace series without ranges is unchanged', () => {
    const { points } = run(2, 300)
    expect(computePaceSeries(points, 30, [])).toEqual(computePaceSeries(points))
  })
})

describe('a leg longer than 1 km (#4253)', () => {
  it('one 2.3 km leg after a GPS gap is a split per km, interpolated, not one bogus km', () => {
    const before = run(0.5, 300).points
    const startT = before.at(-1)!.t
    const points: RoutePoint[] = [
      ...before,
      { lat: lat(0.5 + 2.3), lng: 153.02, t: startT + 2.3 * 500 * 1000 },
    ]
    const legEnd = points.at(-1)!
    for (let i = 1; i <= 270; i++) {
      points.push({ lat: lat(2.8 + (i * 2) / 300), lng: 153.02, t: legEnd.t + i * 2000 })
    }
    const splits = computeSplits(points)
    expect(splits.map(s => s.km)).toEqual([1, 2, 3, 4])
    // 0.5 km at 5:00 then 0.5 at 8:20; 8:20; 0.8 km at 8:20 then 0.2 at 5:00; 5:00.
    const expected = [400, 500, 460, 300]
    splits.forEach((split, i) => expect(Math.abs(split.paceSec - expected[i])).toBeLessThanOrEqual(3))
  })
})
