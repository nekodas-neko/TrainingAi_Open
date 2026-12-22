import { describe, expect, it } from 'vitest'
import { encodeRoute } from '../activity/route-encoding'
import { groupRouteRepeats, type RouteRunInput } from '../activity/route-groups'

// Made-up coordinates only.
const M_PER_DEG = 111_195
const pt = (x: number, y: number) => ({ lat: -27.47 + y / M_PER_DEG, lng: 153.02 + x / (M_PER_DEG * Math.cos((-27.47 * Math.PI) / 180)) })
const route = (...xy: [number, number][]) => encodeRoute(xy.map(([x, y]) => pt(x, y)))
const run = (key: string, date: string, km: number | null, polyline: string | null): RouteRunInput => ({ key, date, distanceKm: km, routePolyline: polyline })

describe('groupRouteRepeats', () => {
  it('groups two runs whose ends drift by GPS error inside the tolerance', () => {
    const r = groupRouteRepeats([
      run('a', '2026-11-01', 5.0, route([0, 0], [2500, 100], [5000, 0])),
      run('b', '2026-11-08', 5.1, route([40, -30], [2500, 90], [5030, 50])),
    ])
    expect(r.groups).toEqual([{ keys: ['a', 'b'], distanceKm: 5.0 }])
    expect(r.leftOut).toBe(0)
  })

  it('keeps runs apart when an end is outside the tolerance', () => {
    const r = groupRouteRepeats([
      run('a', '2026-11-01', 5.0, route([0, 0], [5000, 0])),
      run('b', '2026-11-08', 5.0, route([250, 0], [5000, 0])),
    ])
    expect(r.groups).toEqual([])
    expect(r.alone).toBe(2)
  })

  it('groups loops that start and end in the same place', () => {
    const loop = (dx: number) => route([dx, 0], [1000, 800], [0, 1600], [-1000, 800], [dx + 20, 15])
    const r = groupRouteRepeats([run('a', '2026-11-01', 5.2, loop(0)), run('b', '2026-11-09', 5.3, loop(30)), run('c', '2026-11-16', 5.2, loop(-20))])
    expect(r.groups).toHaveLength(1)
    expect(r.groups[0].keys).toEqual(['a', 'b', 'c'])
  })

  it('keeps apart the same start with a different distance', () => {
    const r = groupRouteRepeats([
      run('a', '2026-11-01', 5.0, route([0, 0], [5000, 0])),
      run('b', '2026-11-08', 5.5, route([0, 0], [5000, 20])),
    ])
    expect(r.groups).toEqual([])
  })

  it('keeps the same road run the other way round apart', () => {
    const r = groupRouteRepeats([
      run('a', '2026-11-01', 5.0, route([0, 0], [5000, 0])),
      run('b', '2026-11-08', 5.0, route([5000, 0], [0, 0])),
    ])
    expect(r.groups).toEqual([])
  })

  it('leaves out and counts runs with no route, a one-point route or no distance', () => {
    const r = groupRouteRepeats([
      run('a', '2026-11-01', 5.0, route([0, 0], [5000, 0])),
      run('b', '2026-11-08', 5.0, route([0, 0], [5000, 0])),
      run('c', '2026-11-09', 5.0, null),
      run('d', '2026-11-10', 5.0, ''),
      run('e', '2026-11-11', null, route([0, 0], [5000, 0])),
      run('f', '2026-11-12', 5.0, route([0, 0])),
    ])
    expect(r.groups.map((g) => g.keys)).toEqual([['a', 'b']])
    expect(r.leftOut).toBe(4)
  })

  it('shows no group for a single run, and counts it as alone', () => {
    const r = groupRouteRepeats([run('a', '2026-11-01', 5.0, route([0, 0], [5000, 0]))])
    expect(r.groups).toEqual([])
    expect(r.alone).toBe(1)
    expect(groupRouteRepeats([])).toEqual({ groups: [], leftOut: 0, alone: 0 })
  })

  it('does not drift a group across the map by chaining small steps', () => {
    const r = groupRouteRepeats([
      run('a', '2026-11-01', 5.0, route([0, 0], [5000, 0])),
      run('b', '2026-11-02', 5.0, route([80, 0], [5000, 0])),
      run('c', '2026-11-03', 5.0, route([160, 0], [5000, 0])),
    ])
    expect(r.groups.map((g) => g.keys)).toEqual([['a', 'b']])
    expect(r.alone).toBe(1)
  })

  it('orders a group oldest first whatever order the runs arrive in', () => {
    const r = groupRouteRepeats([
      run('late', '2026-11-20', 5.0, route([0, 0], [5000, 0])),
      run('early', '2026-11-01', 5.0, route([0, 0], [5000, 0])),
    ])
    expect(r.groups[0].keys).toEqual(['early', 'late'])
  })

  it('groups runs on one date the same way whatever order the list came in', () => {
    // b is 80 m from a and from c; a and c are 160 m apart, so the anchor decides the group.
    const runs = [
      run('a', '2026-11-01', 5.0, route([0, 0], [5000, 0])),
      run('b', '2026-11-01', 5.0, route([80, 0], [5080, 0])),
      run('c', '2026-11-01', 5.0, route([160, 0], [5160, 0])),
    ]
    const orders = [[0, 1, 2], [1, 0, 2], [2, 1, 0], [2, 0, 1]].map((o) => groupRouteRepeats(o.map((i) => runs[i])).groups)
    for (const groups of orders) expect(groups).toEqual(orders[0])
  })

  it('puts the biggest group first, then the one run in most recently', () => {
    const there = route([0, 0], [5000, 0])
    const elsewhere = route([0, 3000], [5000, 3000])
    const r = groupRouteRepeats([
      run('a1', '2026-11-01', 5.0, there),
      run('a2', '2026-11-05', 5.0, there),
      run('b1', '2026-11-02', 5.0, elsewhere),
      run('b2', '2026-11-20', 5.0, elsewhere),
    ])
    expect(r.groups.map((g) => g.keys[0])).toEqual(['b1', 'a1'])
  })
})
