import { describe, expect, it } from 'vitest'
import type { RoutePoint } from '../activity/route-encoding'
import { filterFix, filterTrack, initialFixFilterState, removeSpikes, speedCeilingMps } from '../activity/route-fix-filter'
import { computeElevationChange, computeTotalDistanceKm, haversineDistanceKm } from '../activity/route-metrics'

// Made-up coordinates only. Local midday, clear of any date boundary.
const t0 = Date.parse('2026-10-12T12:00:00+10:00')
const M_PER_DEG = 111_195
const at = (x: number, y: number, sec: number, extra: Partial<RoutePoint> = {}): RoutePoint => ({
  lat: -27.47 + y / M_PER_DEG,
  lng: 153.02 + x / (M_PER_DEG * Math.cos((-27.47 * Math.PI) / 180)),
  t: t0 + sec * 1000,
  ...extra,
})

// A small seeded generator, so the replay is the same every run.
function rng(seed: number) {
  let s = seed
  const uniform = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
  const gauss = () => Math.sqrt(-2 * Math.log(uniform() || 1e-9)) * Math.cos(2 * Math.PI * uniform())
  return { uniform, gauss }
}

/** A 2.4 km circular walk at 1.3 m/s, a fix every 3 s, Gaussian noise of `sigma` metres a side, 10% bad
 *  fixes (30-80 m accuracy, 40-150 m off), a 6-fix unsettled start. Good fixes report 10-14 m accuracy. */
function noisyLoop(sigma: number) {
  const { uniform, gauss } = rng(42)
  const radius = 2400 / (2 * Math.PI)
  const fixes: RoutePoint[] = []
  const total = Math.round(2400 / 1.3 / 3)
  for (let i = -6; i < total; i++) {
    const sec = 3 * (i + 6)
    const angle = (Math.max(i, 0) * 3 * 1.3) / radius
    let x = radius * Math.cos(angle), y = radius * Math.sin(angle), acc = 10 + uniform() * 4
    if (i < 0) {
      // Unsettled start: wandering fixes, with the phone still reporting a poor accuracy.
      x += gauss() * 40
      y += gauss() * 40
      acc = 30 + uniform() * 50
    } else if (uniform() < 0.1) {
      const off = 40 + uniform() * 110, dir = uniform() * 2 * Math.PI
      x += off * Math.cos(dir)
      y += off * Math.sin(dir)
      acc = 30 + uniform() * 50
    } else {
      x += gauss() * sigma
      y += gauss() * sigma
    }
    fixes.push(at(x, y, sec, { acc }))
  }
  return fixes
}
// What the app counted before: every fix at least 5 m from the last one kept.
function bareFiveMetreRule(fixes: RoutePoint[]) {
  const kept: RoutePoint[] = []
  for (const fix of fixes) {
    const last = kept.at(-1)
    if (!last || (fix.t > last.t && haversineDistanceKm(last, fix) * 1000 >= 5)) kept.push(fix)
  }
  return kept
}

describe('fix filter replay (#4235)', () => {
  it('a noisy 2.4 km loop read over 3.5 km before, and reads within 10% of 2.4 km after', () => {
    const fixes = noisyLoop(3)
    expect(computeTotalDistanceKm(bareFiveMetreRule(fixes))).toBeGreaterThan(3.5)
    const km = computeTotalDistanceKm(removeSpikes(filterTrack(fixes, 'walk')))
    expect(km).toBeGreaterThan(2.4 * 0.9)
    expect(km).toBeLessThan(2.4 * 1.1)
  })
  it('at 8 m of noise a side the filter cuts the over-count by a third or more, and no further', () => {
    // Raw fixes this noisy cannot be summed to the true length: each kept chord carries the noise
    // of both its ends. Recorded as a known limit (a smoother is a separate piece of work).
    const fixes = noisyLoop(8)
    const before = computeTotalDistanceKm(bareFiveMetreRule(fixes))
    const after = computeTotalDistanceKm(removeSpikes(filterTrack(fixes, 'walk')))
    expect(after).toBeLessThan(before * 0.67)
    expect(after).toBeGreaterThan(2.4)
  })
  it('keeps nothing until a fix is settled', () => {
    const kept = filterTrack([at(0, 0, 0, { acc: 60 }), at(30, 0, 3, { acc: 40 }), at(1, 0, 6, { acc: 10 })], 'walk')
    expect(kept).toHaveLength(1)
    expect(kept[0].acc).toBe(10)
  })
  it('drops a fix over 25 m accuracy, and judges a fix with no accuracy by the other rules', () => {
    const base = at(0, 0, 0, { acc: 5 })
    expect(filterFix(base, initialFixFilterState, at(20, 0, 10, { acc: 26 }), 4).keep).toBe(false)
    expect(filterFix(base, initialFixFilterState, at(20, 0, 10), 4).keep).toBe(true)
    expect(filterFix(undefined, initialFixFilterState, at(0, 0, 0), 4).keep).toBe(true)
  })
  it("treats standing jitter inside the fix's own error as no distance", () => {
    const base = at(0, 0, 0, { acc: 12 })
    expect(filterFix(base, initialFixFilterState, at(8, 0, 3, { acc: 12 }), 4).keep).toBe(false)
    expect(filterFix(base, initialFixFilterState, at(13, 0, 6, { acc: 12 }), 4).keep).toBe(true)
    // The floor tops out at 15 m however poor the accuracy.
    expect(filterFix(at(0, 0, 0, { acc: 24 }), initialFixFilterState, at(16, 0, 9, { acc: 24 }), 4).keep).toBe(true)
  })
  it('has a ceiling per activity and never reads a session name', () => {
    expect([speedCeilingMps('walk'), speedCeilingMps('hike'), speedCeilingMps('run'), speedCeilingMps('cycle'), speedCeilingMps('other')]).toEqual([4, 4, 8, 20, 8])
    const base = at(0, 0, 0)
    // 30 m in 3 s is 10 m/s: too fast for a walk or run, fine for a bike.
    expect(filterFix(base, initialFixFilterState, at(30, 0, 3), 4).keep).toBe(false)
    expect(filterFix(base, initialFixFilterState, at(30, 0, 3), speedCeilingMps('cycle')).keep).toBe(true)
  })
  it('recovers from a 200 m tunnel jump once three fixes agree', () => {
    const fixes = [at(0, 0, 0), at(4, 0, 3), at(8, 0, 6)]
    for (let i = 0; i < 12; i++) fixes.push(at(208 + i * 6, 0, 9 + i * 3))
    const kept = filterTrack(fixes, 'walk')
    // The two fixes that disagreed on their own are held back; the third re-anchors the track.
    expect(kept.some((p) => p.t === fixes[5].t)).toBe(true)
    expect(kept.at(-1)).toBe(fixes.at(-1))
    expect(kept.filter((p) => p.t > fixes[5].t).length).toBeGreaterThanOrEqual(2)
  })
  it('does not re-anchor on rejected fixes that disagree with each other', () => {
    const fixes = [at(0, 0, 0), at(200, 0, 3), at(-200, 0, 6), at(0, 200, 9), at(6, 0, 12), at(12, 0, 15)]
    expect(filterTrack(fixes, 'walk').map((p) => p.t)).toEqual([fixes[0].t, fixes[4].t, fixes[5].t])
  })
})

describe('spike removal (#4235)', () => {
  it('drops a there-and-back spike and leaves a real turn', () => {
    const spike = [at(0, 0, 0), at(40, 0, 30), at(0, 5, 60), at(-40, 0, 90)]
    expect(removeSpikes(spike)).toHaveLength(3)
    const corner = [at(0, 0, 0), at(40, 0, 30), at(40, 40, 60), at(0, 40, 90)]
    expect(removeSpikes(corner)).toHaveLength(4)
  })
})

describe('elevation hysteresis (#4235)', () => {
  it('a flat noisy track gains under 10 m', () => {
    const { gauss } = rng(7)
    const points = Array.from({ length: 600 }, (_, i) => at(i * 4, 0, i * 3, { ele: 20 + gauss() * 0.5 }))
    const { gainM, lossM } = computeElevationChange(points)
    expect(gainM).toBeLessThan(10)
    expect(lossM).toBeLessThan(10)
  })
  it('counts a real 20 m climb in steps of at least 3 m', () => {
    const points = Array.from({ length: 21 }, (_, i) => at(i * 4, 0, i * 3, { ele: 10 + i }))
    expect(computeElevationChange(points)).toEqual({ gainM: 18, lossM: 0 })
  })
})
