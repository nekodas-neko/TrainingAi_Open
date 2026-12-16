/**
 * #4816 run pace planner arithmetic. Made-up distances and times only.
 */
import { describe, it, expect } from 'vitest'
import {
  KM_PER_MILE, MAX_PLAN_DISTANCE_KM, formatClockTime, formatSpeedKmh, formatUnits, paceSecPerMile, parseClock, planLines,
  readoutText, solvePace, splitTable,
} from '../pace-plan'

describe('solvePace: a distance and one figure give the other two', () => {
  it('goal time to pace, speed and the per-mile pace', () => {
    const f = solvePace(10, { kind: 'time', sec: 52 * 60 })!
    expect(f.paceSecPerKm).toBeCloseTo(312, 6)
    expect(f.speedKmh).toBeCloseTo(11.538, 3)
    expect(Math.round(paceSecPerMile(f.paceSecPerKm))).toBe(502)
    expect(readoutText(f)).toBe('10.0 km in 52:00: 5:12 per km, 11.5 km/h, 8:22 per mile.')
  })
  it('pace and speed give the same plan as the time they imply', () => {
    const fromPace = solvePace(10, { kind: 'pace', secPerKm: 312 })!
    const fromSpeed = solvePace(10, { kind: 'speed', kmh: 3600 / 312 })!
    expect(fromPace.timeSec).toBeCloseTo(3120, 6)
    expect(fromSpeed.timeSec).toBeCloseTo(3120, 6)
    expect(formatClockTime(solvePace(21.0975, { kind: 'pace', secPerKm: 300 })!.timeSec)).toBe('1:45:29')
  })
  it('nonsense is null: zero, negative, not finite, out of range, and a pace no one runs', () => {
    const bad = [0, -5, Number.NaN, Number.POSITIVE_INFINITY]
    for (const v of bad) {
      expect(solvePace(v, { kind: 'pace', secPerKm: 300 })).toBeNull()
      expect(solvePace(10, { kind: 'time', sec: v })).toBeNull()
      expect(solvePace(10, { kind: 'pace', secPerKm: v })).toBeNull()
      expect(solvePace(10, { kind: 'speed', kmh: v })).toBeNull()
    }
    expect(solvePace(0.05, { kind: 'pace', secPerKm: 300 })).toBeNull()
    expect(solvePace(MAX_PLAN_DISTANCE_KM + 1, { kind: 'pace', secPerKm: 300 })).toBeNull()
    expect(solvePace(10, { kind: 'time', sec: 10 })).toBeNull() // 1 s a km
    expect(solvePace(10, { kind: 'speed', kmh: 0.1 })).toBeNull() // 10 h a km
    expect(solvePace(10, { kind: 'speed', kmh: 60 })).toBeNull()
  })
})

describe('parseClock and formatClockTime', () => {
  it('reads m:ss, h:mm:ss and bare minutes', () => {
    expect(parseClock('52:00')).toBe(3120)
    expect(parseClock('5:12')).toBe(312)
    expect(parseClock('1:05:30')).toBe(3930)
    expect(parseClock(' 45 ')).toBe(2700)
  })
  it('refuses the rest', () => {
    for (const text of ['', ' ', '0', '0:00', '5:75', '1:75:00', 'abc', '5:', ':30', '1:2:3:4', '-5:00', '5.5', '5:12.5', '1e3', '99999']) {
      expect(parseClock(text), text).toBeNull()
    }
  })
  it('rounds the total before it splits, so 5:59.6 is 6:00 and never 5:60', () => {
    expect(formatClockTime(359.6)).toBe('6:00')
    expect(formatClockTime(3599.6)).toBe('1:00:00')
    expect(formatClockTime(-1)).toBe('—')
    expect(formatClockTime(Number.NaN)).toBe('—')
  })
  it('speed to one decimal', () => expect(formatSpeedKmh(11.538)).toBe('11.5 km/h'))
})

describe('splitTable', () => {
  it('even splits in kilometres, the last one partial', () => {
    const rows = splitTable({ distanceKm: 10.4, paceSecPerKm: 300, unit: 'km' })!
    expect(rows).toHaveLength(11)
    expect(rows[0]).toMatchObject({ index: 1, units: 1, timeSec: 300, cumulativeSec: 300 })
    expect(rows[10].units).toBeCloseTo(0.4, 9)
    expect(rows[10].timeSec).toBeCloseTo(120, 6)
    expect(rows[10].cumulativeSec).toBeCloseTo(3120, 6)
    expect(formatUnits(rows[10].units)).toBe('0.4')
  })
  it('in miles the same plan has the same total time and a pace per mile', () => {
    const km = splitTable({ distanceKm: 10, paceSecPerKm: 312, unit: 'km' })!
    const mi = splitTable({ distanceKm: 10, paceSecPerKm: 312, unit: 'mi' })!
    expect(mi).toHaveLength(7)
    expect(mi[0].timeSec).toBeCloseTo(312 * KM_PER_MILE, 6)
    expect(mi.at(-1)!.cumulativeSec).toBeCloseTo(km.at(-1)!.cumulativeSec, 6)
    expect(formatUnits(mi.at(-1)!.units)).toBe('0.21')
  })
  it('a slower start keeps the goal time: the first half slower, the second faster by the same amount', () => {
    const even = splitTable({ distanceKm: 10, paceSecPerKm: 312, unit: 'km' })!
    const rows = splitTable({ distanceKm: 10, paceSecPerKm: 312, unit: 'km', slowerStartSec: 6 })!
    expect(rows[0].timeSec).toBe(318)
    expect(rows[4].timeSec).toBe(318)
    expect(rows[5].timeSec).toBe(306)
    expect(rows[9].cumulativeSec).toBeCloseTo(even[9].cumulativeSec, 9)
  })
  it('an odd distance mixes both paces in the split that holds the half-way point, and the total still holds', () => {
    const rows = splitTable({ distanceKm: 7, paceSecPerKm: 300, unit: 'km', slowerStartSec: 10 })!
    expect(rows[3].timeSec).toBeCloseTo(0.5 * 310 + 0.5 * 290, 9) // km 4 holds the half-way point 3.5
    expect(rows[6].cumulativeSec).toBeCloseTo(2100, 9)
    expect(rows[0].paceSecPerKm).toBe(310)
    expect(rows[6].paceSecPerKm).toBe(290)
  })
  it('nonsense is null: a bad distance or pace, a fractional or out-of-range slower start, a faster half that is not a pace', () => {
    expect(splitTable({ distanceKm: 0, paceSecPerKm: 300, unit: 'km' })).toBeNull()
    expect(splitTable({ distanceKm: 10, paceSecPerKm: Number.NaN, unit: 'km' })).toBeNull()
    expect(splitTable({ distanceKm: 10, paceSecPerKm: 300, unit: 'km', slowerStartSec: 31 })).toBeNull()
    expect(splitTable({ distanceKm: 10, paceSecPerKm: 300, unit: 'km', slowerStartSec: -1 })).toBeNull()
    expect(splitTable({ distanceKm: 10, paceSecPerKm: 300, unit: 'km', slowerStartSec: 2.5 })).toBeNull()
    expect(splitTable({ distanceKm: 10, paceSecPerKm: 125, unit: 'km', slowerStartSec: 10 })).toBeNull()
  })
  it('the longest plan stays inside the row limit', () => {
    expect(splitTable({ distanceKm: MAX_PLAN_DISTANCE_KM, paceSecPerKm: 300, unit: 'km' })).toHaveLength(100)
    expect(splitTable({ distanceKm: MAX_PLAN_DISTANCE_KM, paceSecPerKm: 300, unit: 'mi' })).toHaveLength(63)
  })
})

describe('planLines', () => {
  it('words the even plan and the slower start', () => {
    const lines = planLines({ distanceKm: 10, paceSecPerKm: 312, unit: 'km', slowerStartSec: 6 })
    expect(lines.even).toBe('Even: 5:12 each km.')
    expect(lines.slower).toBe('Start 6 s slower: 5:18 for the first 5 km, 5:06 for the last 5 km.')
  })
  it('has no slower line at 0 s or when the faster half is not a pace, and reads per mile in miles', () => {
    expect(planLines({ distanceKm: 10, paceSecPerKm: 312, unit: 'km', slowerStartSec: 0 }).slower).toBeNull()
    expect(planLines({ distanceKm: 10, paceSecPerKm: 125, unit: 'km', slowerStartSec: 10 }).slower).toBeNull()
    const mi = planLines({ distanceKm: 8.04672, paceSecPerKm: 300, unit: 'mi', slowerStartSec: 10 })
    expect(mi.even).toBe('Even: 8:03 each mile.')
    expect(mi.slower).toBe('Start 10 s slower: 8:13 for the first 2.5 miles, 7:53 for the last 2.5 miles.')
  })
})
