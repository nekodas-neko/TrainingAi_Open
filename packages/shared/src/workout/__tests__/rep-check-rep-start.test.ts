// Where a rep starts is read from the clip (#4994): bottom to bottom, or top to top. Every track here
// is made up.
import { describe, it, expect } from 'vitest'
import { analyseRepClip } from '@trainingai/shared/workout/rep-check/analyse'
import type { LandmarkTrack } from '@trainingai/shared/workout/rep-check/landmarks'
import { buildPathTrack, buildTrack, FRAME, type PathSpec, type Stretch } from './rep-check-fixtures'

const RANGE = 0.25
const opts = { frame: FRAME, equipment: ['barbell'] }
const analyse = (track: LandmarkTrack) => analyseRepClip(track, opts)

interface SetSpec {
  startsAt: 'top' | 'bottom'
  reps: number
  /** Time of the way out and of the way back. */
  moveMs?: number
  /** Pause where the rep starts, between reps. */
  restMs?: number
  /** Pause at the far end of each rep. */
  turnMs?: number
  leadMs?: number
  tailMs?: number
}

/** A set as holds and moves. Level 0 is the bottom, `RANGE` the top. */
function set(spec: SetSpec): PathSpec {
  const { startsAt, reps, moveMs = 900, restMs = 700, turnMs = 100, leadMs = 800, tailMs = 800 } = spec
  const home = startsAt === 'top' ? RANGE : 0
  const away = RANGE - home
  const stretches: Stretch[] = [[leadMs, home]]
  for (let i = 0; i < reps; i++) {
    if (i > 0 && restMs > 0) stretches.push([restMs, home])
    stretches.push([moveMs, away])
    if (turnMs > 0) stretches.push([turnMs, away])
    stretches.push([moveMs, home])
  }
  stretches.push([tailMs, home])
  return { from: home, stretches }
}

const track = (spec: SetSpec) => buildPathTrack(set(spec))
const names = (r: ReturnType<typeof analyse>) => r.reps.map(rep => rep.phases?.map(p => p.name).join(' '))

/** A top-start clip cut to the frames between two times. */
const cut = (t: LandmarkTrack, fromMs: number, toMs = Infinity) => t.filter(f => f.tMs >= fromMs && f.tMs <= toMs)

describe('a set that starts at the top', () => {
  it.each([
    ['a squat', { moveMs: 1100, restMs: 900, turnMs: 100 }],
    ['a bench press', { moveMs: 900, restMs: 500, turnMs: 250 }],
  ])('counts all five reps of %s, each from the top to the top', (_, pace) => {
    const r = analyse(track({ startsAt: 'top', reps: 5, ...pace }))
    expect(r.reps).toHaveLength(5)
    expect(names(r)).toEqual(Array(5).fill('down up'))
    expect(r.incompleteTail).toBeNull()
    for (const rep of r.reps) {
      expect(rep.rangePx).toBeGreaterThan(0.9 * RANGE * FRAME.heightPx)
      expect(rep.durationMs).toBeGreaterThan(1.4 * pace.moveMs)
      expect(rep.durationMs).toBeLessThan(2.4 * pace.moveMs)
      const [down, up] = rep.phases!
      expect([down.fromMs, down.toMs, up.toMs]).toEqual([rep.startMs, up.fromMs, rep.endMs])
      expect(Math.abs(down.durationMs - up.durationMs)).toBeLessThan(0.4 * pace.moveMs)
    }
    // Speed is the way up only, so the pause at the bottom and at the top are not in it.
    const meanUp = r.reps.map(x => x.speed!.meanUp.pxPerS)
    for (const v of meanUp) expect(v).toBeGreaterThan((0.6 * RANGE * FRAME.heightPx * 1000) / pace.moveMs)
    expect(Math.max(...meanUp) / Math.min(...meanUp)).toBeLessThan(1.15)
    expect(r.bestRepIndex).not.toBeNull()
    expect(r.reps[0].joints?.left_elbow).not.toBeNull()
    expect(r.reps[0].paths?.midpoint).not.toBeNull()
  })

  it('counts one rep', () => {
    const r = analyse(track({ startsAt: 'top', reps: 1 }))
    expect(r.reps).toHaveLength(1)
    expect(names(r)).toEqual(['down up'])
  })

  it('counts reps with no pause anywhere, touch and go', () => {
    const r = analyse(track({ startsAt: 'top', reps: 5, restMs: 0, turnMs: 0 }))
    expect(r.reps).toHaveLength(5)
    expect(names(r)).toEqual(Array(5).fill('down up'))
  })

  it('does not count reaching up to the bar and letting go of it', () => {
    const squats = set({ startsAt: 'top', reps: 5 })
    const r = analyse(
      buildPathTrack({
        from: -0.2,
        stretches: [[500, -0.2], [900, RANGE], ...squats.stretches, [800, -0.2], [600, -0.2]],
      }),
    )
    expect(r.reps).toHaveLength(5)
    expect(names(r)).toEqual(Array(5).fill('down up'))
  })

  it('does not count a walk-out: the hands dip a little and settle', () => {
    const squats = set({ startsAt: 'top', reps: 5 })
    const r = analyse(
      buildPathTrack({
        from: RANGE - 0.03,
        stretches: [[600, RANGE - 0.03], [500, RANGE], [400, RANGE - 0.02], [400, RANGE], ...squats.stretches],
      }),
    )
    expect(r.reps).toHaveLength(5)
  })

  it('leaves out a first rep the clip opened part-way down, and cuts the rest top to top', () => {
    const r = analyse(cut(track({ startsAt: 'top', reps: 5, leadMs: 800 }), 1250))
    expect(r.reps).toHaveLength(4)
    expect(names(r)).toEqual(Array(4).fill('down up'))
  })

  it('leaves out a last rep the clip closed part-way up', () => {
    const t = track({ startsAt: 'top', reps: 5, tailMs: 800 })
    const r = analyse(cut(t, 0, t[t.length - 1].tMs - 1250))
    expect(r.reps).toHaveLength(4)
    expect(names(r)).toEqual(Array(4).fill('down up'))
    expect(r.incompleteTail).not.toBeNull()
  })

  it('counts the first and last reps when the clip begins and ends partway through the pause at the top', () => {
    const r = analyse(track({ startsAt: 'top', reps: 3, leadMs: 200, tailMs: 200 }))
    expect(r.reps).toHaveLength(3)
  })

  it('reads a rep across an unseen stretch as unreadable, with no numbers', () => {
    const r = analyse(buildPathTrack({ ...set({ startsAt: 'top', reps: 5 }), hiddenWrists: [[4200, 5200]] }))
    const bad = r.reps.filter(x => !x.readable)
    expect(bad.length).toBeGreaterThanOrEqual(1)
    for (const rep of bad) expect(rep).toMatchObject({ phases: null, rangePx: null, speed: null, score: null })
    expect(r.reps.length).toBeLessThanOrEqual(5)
    expect(r.reps.filter(x => x.readable).length).toBeGreaterThanOrEqual(3)
  })

  it.each([1, 2, 3, 4, 5])('counts five reps carrying 1 percent jitter, seed %s', seed => {
    const r = analyse(buildPathTrack({ ...set({ startsAt: 'top', reps: 5 }), noise: 0.01, seed }))
    expect(r.readableRepCount).toBe(5)
    expect(names(r)).toEqual(Array(5).fill('down up'))
  })

  it('names a press that starts at the top in the order it happens', () => {
    const r = analyseRepClip(track({ startsAt: 'top', reps: 3, turnMs: 100 }), { ...opts, shape: 'overhead_press' })
    expect(names(r)).toEqual(Array(3).fill('lowering dip drive lockout'))
    for (const rep of r.reps) {
      const [lowering, dip, drive, lockout] = rep.phases!
      expect(lowering.durationMs).toBeGreaterThan(0)
      expect(dip.measured).toBe(true)
      expect(drive.durationMs).toBeGreaterThan(0)
      expect(lockout).toMatchObject({ measured: false, durationMs: 0 })
    }
  })
})

describe('a set that starts at the bottom', () => {
  it.each([1, 5])('counts %s reps of a press from the shoulders, bottom to bottom', reps => {
    const r = analyse(track({ startsAt: 'bottom', reps }))
    expect(r.reps).toHaveLength(reps)
    expect(names(r)).toEqual(Array(reps).fill('up down'))
  })

  it('counts touch and go', () => {
    const r = analyse(track({ startsAt: 'bottom', reps: 5, restMs: 0, turnMs: 0 }))
    expect(r.reps).toHaveLength(5)
    expect(names(r)).toEqual(Array(5).fill('up down'))
  })

  it('does not count reaching up to the bar before the first press', () => {
    const presses = set({ startsAt: 'bottom', reps: 5 })
    const r = analyse(
      buildPathTrack({ from: -0.2, stretches: [[500, -0.2], [900, 0], ...presses.stretches] }),
    )
    expect(r.reps).toHaveLength(5)
    expect(names(r)).toEqual(Array(5).fill('up down'))
  })

  it('does not count reaching down to the bar and standing up after, with a reset on the floor', () => {
    const pulls = set({ startsAt: 'bottom', reps: 3, restMs: 1200, turnMs: 200 })
    const r = analyse(
      buildPathTrack({ from: RANGE, stretches: [[500, RANGE], [900, 0], ...pulls.stretches, [900, RANGE], [500, RANGE]] }),
    )
    expect(r.reps).toHaveLength(3)
    expect(names(r)).toEqual(Array(3).fill('up down'))
  })

  it('does not count the reach and the stand around touch and go pulls from the floor', () => {
    const pulls = set({ startsAt: 'bottom', reps: 3, restMs: 0, turnMs: 0, leadMs: 100, tailMs: 100 })
    const r = analyse(
      buildPathTrack({
        from: RANGE,
        // Hands hanging a whole arm below the shoulders, even at the top.
        restHeight: 0.1,
        stretches: [[500, RANGE], [900, 0], ...pulls.stretches, [900, RANGE], [500, RANGE]],
      }),
    )
    expect(r.reps).toHaveLength(3)
    expect(names(r)).toEqual(Array(3).fill('up down'))
  })

  // Hands on straight arms at the bottom, the weight picked up from lower still and set down again.
  it.each([
    ['no pause', { restMs: 0, turnMs: 0 }],
    ['a short pause at both ends', { restMs: 300, turnMs: 300 }],
    ['a long pause at both ends', { restMs: 1000, turnMs: 1000 }],
  ])('counts every curl when the weight is picked up and set down in the clip, with %s', (_, pause) => {
    for (const reps of [2, 3, 5, 8]) {
      const curls = set({ startsAt: 'bottom', reps, leadMs: 300, tailMs: 300, ...pause })
      const r = analyse(
        buildPathTrack({
          from: -0.15,
          restHeight: 0.42,
          stretches: [[500, -0.15], [900, 0], ...curls.stretches, [900, -0.15], [500, -0.15]],
        }),
      )
      expect(r.reps).toHaveLength(reps)
      expect(names(r)).toEqual(Array(reps).fill('up down'))
    }
  })

  it('invents no curl when the clip opens and closes in the middle of one', () => {
    const curls = buildPathTrack({ ...set({ startsAt: 'bottom', reps: 6, restMs: 0, turnMs: 0, leadMs: 0, tailMs: 0 }), restHeight: 0.42 })
    const r = analyse(cut(curls, 600, curls[curls.length - 1].tMs - 600))
    expect(r.reps).toHaveLength(4)
  })

  it('counts nothing in a still clip', () => {
    expect(analyse(buildTrack({ reps: [], leadMs: 4000, noise: 0.01 })).reps).toHaveLength(0)
  })
})

describe('the sweep: never more reps than were made', () => {
  const PACES = [600, 1000, 1600]
  const PAUSES = [
    { restMs: 0, turnMs: 0 },
    { restMs: 800, turnMs: 100 },
  ]
  const cases = (['top', 'bottom'] as const).flatMap(startsAt =>
    PACES.flatMap(moveMs =>
      PAUSES.flatMap(pause =>
        Array.from({ length: 12 }, (_, i): SetSpec => ({ startsAt, moveMs, reps: i + 1, ...pause })),
      ),
    ),
  )

  it(`counts all ${cases.length} made-up sets exactly`, () => {
    const counted = cases.map(spec => ({ spec, count: analyse(track(spec)).reps.length }))
    expect(counted.filter(c => c.count > c.spec.reps)).toEqual([])
    const wrong = counted.filter(c => c.count !== c.spec.reps)
    expect(wrong).toEqual([])
  })
})
