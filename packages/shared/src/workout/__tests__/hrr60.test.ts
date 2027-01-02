// #2457 / #2299 v2: HRR60 exists only where the series is dense enough to see the minute after a set.
import { describe, it, expect } from 'vitest'
import { deriveHrr60, deriveHrrAt, personalHrr60Bar, restAdequateFromHrr60, withHrr60Recovery, setRestAnchorMs, HRR60_BAR_MIN_SETS } from '../hrr60'
import { computeSetHrStats, type RichSetMarker } from '../set-hr-stats'

const END = 1_000_000
type R = { timestamp: Date; bpm: number; source?: string | null }
const at = (offsetMs: number, bpm: number, source: string | null = 'chest_strap'): R =>
  ({ timestamp: new Date(END + offsetMs), bpm, source })
/** 1 Hz from `fromS` to `toS` seconds after the set end, falling 1 bpm a second from 150. */
const strap = (fromS = 0, toS = 60, source: string | null = 'chest_strap') =>
  Array.from({ length: toS - fromS + 1 }, (_, k) => at((fromS + k) * 1000, 150 - (fromS + k), source))

describe('deriveHrr60', () => {
  it('measures HR(end) − HR(end + 60 s) from a 1 Hz strap series', () => {
    expect(deriveHrr60(strap(), END)).toEqual({ bpm: 60, source: 'chest_strap' })
  })

  it('accepts anchors up to 3 s off and rejects 4 s', () => {
    const shifted = strap(3, 57) // nearest readings sit exactly 3 s inside each anchor
    expect(deriveHrr60(shifted, END)?.bpm).toBe(54)
    expect(deriveHrr60(strap(4, 60), END)).toBeNull()
    expect(deriveHrr60(strap(0, 56), END)).toBeNull()
  })

  it('accepts a 5 s gap and rejects a 6 s gap between the anchors', () => {
    const five = strap().filter(r => { const s = (r.timestamp.getTime() - END) / 1000; return s <= 20 || s >= 25 })
    expect(deriveHrr60(five, END)?.bpm).toBe(60)
    const six = strap().filter(r => { const s = (r.timestamp.getTime() - END) / 1000; return s <= 20 || s >= 26 })
    expect(deriveHrr60(six, END)).toBeNull()
  })

  it('rejects ring-density points even when both anchors are hit exactly', () => {
    const ring = [at(0, 110, 'ble'), at(30_000, 100, 'ble'), at(60_000, 95, 'ble')]
    expect(deriveHrr60(ring, END)).toBeNull()
  })

  it('reads unsorted input the same as sorted', () => {
    expect(deriveHrr60([...strap()].reverse(), END)?.bpm).toBe(60)
  })

  it('reports mixed provenance when the anchors come from different devices', () => {
    const s = strap()
    s[60] = { ...s[60], source: 'watch' }
    expect(deriveHrr60(s, END)?.source).toBe('mixed')
  })

  it('never throws: empty, null end, non-finite values all give null', () => {
    expect(deriveHrr60([], END)).toBeNull()
    expect(deriveHrr60(strap(), null)).toBeNull()
    expect(deriveHrr60(strap(), Number.NaN)).toBeNull()
    expect(deriveHrr60([at(0, Number.NaN), at(60_000, 90)], END)).toBeNull()
    expect(deriveHrr60([{ timestamp: new Date(Number.NaN), bpm: 100 }], END)).toBeNull()
  })

  it('a negative recovery (HR still climbing) is a real value, not null', () => {
    const climbing = Array.from({ length: 61 }, (_, k) => at(k * 1000, 100 + Math.floor(k / 20)))
    expect(deriveHrr60(climbing, END)?.bpm).toBe(-3)
  })
})

describe('restAdequateFromHrr60', () => {
  it('is null with no measurement, otherwise the 15 bpm bar', () => {
    expect(restAdequateFromHrr60(null)).toBeNull()
    expect(restAdequateFromHrr60(14)).toBe(false)
    expect(restAdequateFromHrr60(15)).toBe(true)
  })
})

describe('deriveHrrAt (#2601)', () => {
  it('is HRR60 at 60 s, and the same rule at any offset', () => {
    const s = strap(0, 120)
    expect(deriveHrrAt(s, END, 60_000)).toEqual(deriveHrr60(s, END))
    expect(deriveHrrAt(s, END, 30_000)?.bpm).toBe(30)
    expect(deriveHrrAt(s, END, 120_000)?.bpm).toBe(120)
    expect(deriveHrrAt(strap(0, 60), END, 90_000)).toBeNull()
    expect(deriveHrrAt(s, END, 0)).toBeNull()
  })
})

describe('personalHrr60Bar (#2299 step 2)', () => {
  const n = (len: number, v: number) => Array.from({ length: len }, () => v)
  it(`keeps the population 15 until ${HRR60_BAR_MIN_SETS} measured sets exist`, () => {
    expect(personalHrr60Bar(n(HRR60_BAR_MIN_SETS - 1, 8))).toBe(15)
    expect(personalHrr60Bar(n(HRR60_BAR_MIN_SETS, 8))).toBe(8)
  })
  it('is the median, clamped to 5–15: never harsher than 15', () => {
    expect(personalHrr60Bar([...n(10, 9), ...n(10, 11)])).toBe(10)
    expect(personalHrr60Bar(n(25, 30))).toBe(15)
    expect(personalHrr60Bar(n(25, 2))).toBe(5)
  })
  it('ignores non-finite values', () => {
    expect(personalHrr60Bar([...n(19, 8), Number.NaN])).toBe(15)
  })
})

describe('withHrr60Recovery — the live recap (#2299 step 2)', () => {
  it('replaces the nearest-reading hrr1 with HRR60 and judges it against the bar', () => {
    const stats = [
      { setEndMs: END, loggedAt: new Date(END), hrr1: 12, adequate: false },
      // A ring-only set: the old rule had a value; HRR60 has none, so no mark.
      { setEndMs: END + 600_000, loggedAt: new Date(END + 600_000), hrr1: 3, adequate: false },
    ]
    const readings = [...strap(), at(600_000, 110, 'ble'), at(660_000, 107, 'ble')]
    expect(withHrr60Recovery(stats, readings, 10).map(s => [s.hrr1, s.adequate])).toEqual([[60, true], [null, null]])
    expect(withHrr60Recovery(stats, readings, 61)[0].adequate).toBe(false)
  })
})

// #3238: the live writer anchors a set's rest on the timed set end.
describe('the live writer anchors on the set end (#3238)', () => {
  const marker = (setEndMs: number | null, loggedAtMs: number): RichSetMarker => ({
    setLogId: 's', exerciseLogId: 'e', exerciseId: 'x', exerciseName: 'Squat', phaseType: 'peak', setNumber: 1,
    intensityPct: 80, plannedPct: 80, plannedReps: 5, restTakenSec: 90, plannedRestSec: 90,
    setStartMs: setEndMs == null ? null : setEndMs - 30_000, setEndMs, loggedAt: new Date(loggedAtMs),
  })
  const live = (m: RichSetMarker) => computeSetHrStats(strap(), [m], { maxHr: 190, restingHr: 60 })[0].hrr1Bpm

  it('timed set whose set_end_ms differs from logged_at: measured from the set end', () => {
    const m = marker(END, END + 20_000) // the strap series is only dense from the real set end
    expect(live(m)).toBe(60)
  })

  it('untimed set: falls back to logged_at', () => {
    const m = marker(null, END)
    expect(live(m)).toBe(60)
  })

  it('setRestAnchorMs prefers the timed end, then logged_at, then null', () => {
    expect(setRestAnchorMs(5, new Date(9))).toBe(5)
    expect(setRestAnchorMs(null, new Date(9))).toBe(9)
    expect(setRestAnchorMs(undefined, null)).toBeNull()
  })
})
