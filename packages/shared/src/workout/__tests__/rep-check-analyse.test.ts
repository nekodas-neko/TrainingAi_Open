// The whole rep check on made-up tracks: counting, scoring against the best rep, and the scale rule.
import { describe, it, expect } from 'vitest'
import { analyseRepClip } from '@trainingai/shared/workout/rep-check/analyse'
import { metersPerPixel, upSpeeds } from '@trainingai/shared/workout/rep-check/scale'
import { buildTrack, CLEAN_PRESS, FRAME, type TrackSpec } from './rep-check-fixtures'

const opts = { frame: FRAME, equipment: ['barbell'] }

// Three reps of unequal size, pace and path: the middle one is the longest.
const UNEVEN: TrackSpec = {
  shape: 'press',
  reps: [
    { periodMs: 3000, rangeFrac: 0.27, driftFrac: 0.03 },
    { periodMs: 3000, rangeFrac: 0.3, driftFrac: 0.005 },
    { periodMs: 3900, rangeFrac: 0.3, driftFrac: 0.005 },
  ],
}

describe('analyseRepClip', () => {
  it('counts and describes a clean set', () => {
    const r = analyseRepClip(buildTrack(CLEAN_PRESS), { ...opts, shape: 'overhead_press' })
    expect(r.readableRepCount).toBe(3)
    expect(r.unreadableRepCount).toBe(0)
    expect(r.noClearReps).toBe(false)
    expect(r.profile).toMatchObject({ equipmentClass: 'barbell', shape: 'overhead_press' })
    expect(r.reps[1].phases?.map(p => p.name)).toEqual(['dip', 'drive', 'lockout', 'lowering'])
    expect(r.reps[1].joints?.left_elbow).not.toBeNull()
    expect(r.reps[1].paths?.midpoint).not.toBeNull()
  })

  it('gives the best rep 100 and scores the others against it', () => {
    const r = analyseRepClip(buildTrack(UNEVEN), opts)
    expect(r.compared).toBe(true)
    expect(r.bestRepIndex).not.toBeNull()
    const best = r.reps[r.bestRepIndex as number]
    expect(best.score).toMatchObject({ range: 100, overall: 100, isBest: true })
    const others = r.reps.filter((_, i) => i !== r.bestRepIndex)
    expect(others.every(x => (x.score?.overall ?? 100) < 100)).toBe(true)
    // The slow third rep is paced 30% off the best, the short first rep has less range.
    expect(r.reps[2].score?.labels.tempo).toMatch(/slower than your best rep$/)
    expect(r.reps[0].score?.labels.range).toMatch(/shorter range than your best rep$/)
    expect(r.reps[0].score?.labels.path).toMatch(/wider than your best rep$/)
  })

  it('scores nothing for a single rep: there is no other rep to compare with', () => {
    const r = analyseRepClip(buildTrack({ shape: 'press', reps: [{ periodMs: 3000, rangeFrac: 0.3 }] }), opts)
    expect(r.readableRepCount).toBe(1)
    expect(r.compared).toBe(false)
    expect(r.bestRepIndex).toBeNull()
    expect(r.reps[0].score).toBeNull()
    expect(r.reps[0].speed?.meanUp.relativeToBest).toBeNull()
  })

  it('gives a rep that crosses an unread stretch no numbers, and keeps the stretch', () => {
    const r = analyseRepClip(buildTrack({ ...CLEAN_PRESS, hiddenWrists: [[4800, 6500]] }), opts)
    expect(r.unread).toHaveLength(1)
    expect(r.unreadableRepCount).toBeGreaterThanOrEqual(1)
    const bad = r.reps.find(x => !x.readable)!
    expect(bad).toMatchObject({ phases: null, rangePx: null, joints: null, paths: null, speed: null, score: null })
  })

  it('does not count a partial rep at the end and reports it', () => {
    const r = analyseRepClip(
      buildTrack({ shape: 'press', reps: CLEAN_PRESS.reps.slice(0, 2), partialRep: { periodMs: 3000, rangeFrac: 0.3, fraction: 0.4 } }),
      opts,
    )
    expect(r.reps).toHaveLength(2)
    expect(r.incompleteTail).not.toBeNull()
  })

  it('says there are no clear reps when the hands barely move, and invents none', () => {
    const r = analyseRepClip(
      buildTrack({ shape: 'sine', reps: [{ periodMs: 2000, rangeFrac: 0.015 }, { periodMs: 2000, rangeFrac: 0.015 }], noise: 0.002 }),
      opts,
    )
    expect(r.noClearReps).toBe(true)
    expect(r.reps).toEqual([])
    expect(r.bestRepIndex).toBeNull()
  })

  it('copes with an empty track', () => {
    const r = analyseRepClip([], opts)
    expect(r).toMatchObject({ frameCount: 0, durationMs: 0, noClearReps: true, reps: [] })
  })

  it('does not change its input and gives the same answer twice', () => {
    const track = buildTrack({ ...UNEVEN, noise: 0.003, seed: 9 })
    const before = JSON.stringify(track)
    expect(analyseRepClip(track, opts)).toEqual(analyseRepClip(track, opts))
    expect(JSON.stringify(track)).toBe(before)
  })

  it('reads the same clip with a different equipment profile without changing the count', () => {
    const track = buildTrack(CLEAN_PRESS)
    const bar = analyseRepClip(track, { ...opts, equipment: ['barbell'] })
    const db = analyseRepClip(track, { ...opts, equipment: ['dumbbell'] })
    const machine = analyseRepClip(track, { ...opts, equipment: ['machine'] })
    expect(db.readableRepCount).toBe(bar.readableRepCount)
    expect(db.reps[0].paths?.left).not.toBeNull()
    expect(machine.reps[0].paths?.midpoint).toBeNull()
    expect(machine.reps[0].score?.path).toBeNull()
  })
})

describe('scale: metres only from a known length', () => {
  const plate = { lengthPx: 300, lengthM: 0.45 }

  it('has no metre figures at all when no length is given', () => {
    const r = analyseRepClip(buildTrack(UNEVEN), opts)
    expect(r.metersPerPixel).toBeNull()
    for (const rep of r.reps) {
      expect(rep.rangeM).toBeNull()
      expect(rep.driftM).toBeNull()
      expect(rep.speed?.meanUp.metersPerS).toBeNull()
      expect(rep.speed?.peakUp.metersPerS).toBeNull()
    }
  })

  it('still gives speed relative to the best rep without a length', () => {
    const r = analyseRepClip(buildTrack(UNEVEN), opts)
    const rel = r.reps.map(x => x.speed?.meanUp.relativeToBest)
    expect(rel.every(v => typeof v === 'number')).toBe(true)
    expect(rel.some(v => v === 1)).toBe(true)
  })

  it('gives metres per second when a plate length is passed, in proportion to the pixels', () => {
    const r = analyseRepClip(buildTrack(UNEVEN), { ...opts, knownLength: plate })
    expect(r.metersPerPixel).toBeCloseTo(0.0015, 10)
    const s = r.reps[1].speed!.meanUp
    expect(s.metersPerS).toBeCloseTo(s.pxPerS * 0.0015, 9)
    expect(r.reps[1].rangeM).toBeCloseTo((r.reps[1].rangePx as number) * 0.0015, 9)
    // A 0.3-of-frame-height rise is about 576 px, so about 0.86 m: a believable press, from the fixture.
    expect(r.reps[1].rangeM!).toBeGreaterThan(0.7)
    expect(r.reps[1].rangeM!).toBeLessThan(1.0)
  })

  it('does not change what is counted or scored, only whether metres are shown', () => {
    const a = analyseRepClip(buildTrack(UNEVEN), opts)
    const b = analyseRepClip(buildTrack(UNEVEN), { ...opts, knownLength: plate })
    expect(b.reps.map(r => r.score)).toEqual(a.reps.map(r => r.score))
    expect(b.reps.map(r => r.speed?.meanUp.relativeToBest)).toEqual(a.reps.map(r => r.speed?.meanUp.relativeToBest))
  })

  it('refuses a length that is missing, zero, negative, not a number, or too small to be a plate', () => {
    expect(metersPerPixel(undefined)).toBeNull()
    expect(metersPerPixel(null)).toBeNull()
    expect(metersPerPixel({ lengthPx: 0, lengthM: 0.45 })).toBeNull()
    expect(metersPerPixel({ lengthPx: 300, lengthM: 0 })).toBeNull()
    expect(metersPerPixel({ lengthPx: -300, lengthM: 0.45 })).toBeNull()
    expect(metersPerPixel({ lengthPx: Number.NaN, lengthM: 0.45 })).toBeNull()
    expect(metersPerPixel({ lengthPx: 4, lengthM: 0.45 })).toBeNull()
    const r = analyseRepClip(buildTrack(CLEAN_PRESS), { ...opts, knownLength: { lengthPx: 0, lengthM: 0.45 } })
    expect(r.reps[0].speed?.meanUp.metersPerS).toBeNull()
  })

  it('has no rise speed for a rise that took no time', () => {
    expect(upSpeeds([], 1000, 1000, 500)).toBeNull()
  })
})

describe('the clip noise floor', () => {
  const still = (noise: number, seed: number): TrackSpec => ({
    shape: 'sine',
    reps: Array.from({ length: 6 }, () => ({ periodMs: 2000, rangeFrac: 0 })),
    noise,
    seed,
  })

  it.each([0.01, 0.02, 0.03, 0.05])(
    'finds no reps in a still clip with wrist jitter at %s of the picture height',
    noise => {
      for (const seed of [1, 2, 3]) {
        const r = analyseRepClip(buildTrack(still(noise, seed)), opts)
        expect(r.reps).toHaveLength(0)
        expect(r.noClearReps).toBe(true)
      }
    },
  )

  it('still counts all five reps of a clean clip carrying 2% jitter', () => {
    const spec: TrackSpec = {
      shape: 'press',
      reps: Array.from({ length: 5 }, () => ({ periodMs: 3000, rangeFrac: 0.3 })),
      noise: 0.02,
      seed: 5,
    }
    const r = analyseRepClip(buildTrack(spec), opts)
    expect(r.readableRepCount).toBe(5)
  })

  it.each([1, 2, 3, 4, 5])('still counts a slow, small lift (8 percent of the height, 1 percent jitter), seed %s', seed => {
    for (const periodMs of [4000, 6000]) {
      const spec: TrackSpec = {
        shape: 'sine',
        reps: Array.from({ length: 5 }, () => ({ periodMs, rangeFrac: 0.08 })),
        noise: 0.01,
        seed,
      }
      expect(analyseRepClip(buildTrack(spec), opts).readableRepCount).toBe(5)
    }
  })

  it('counts nearly every rep of a clean press carrying 4% jitter', () => {
    const counts = [1, 2, 3, 4, 5].map(seed =>
      analyseRepClip(buildTrack({ shape: 'press', reps: Array.from({ length: 5 }, () => ({ periodMs: 3000, rangeFrac: 0.3 })), noise: 0.04, seed }), opts)
        .readableRepCount,
    )
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(4)
    expect(Math.max(...counts)).toBe(5)
  })

  it.each([0.08, 0.12])('finds no reps in a 20-second still clip with %s jitter, over ten seeds', noise => {
    for (let seed = 1; seed <= 10; seed++) {
      const spec: TrackSpec = { shape: 'sine', reps: Array.from({ length: 10 }, () => ({ periodMs: 2000, rangeFrac: 0 })), noise, seed }
      expect(analyseRepClip(buildTrack(spec), opts).reps).toHaveLength(0)
    }
  })
})
