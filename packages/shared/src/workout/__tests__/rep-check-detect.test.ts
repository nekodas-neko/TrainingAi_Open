// Rep detection on made-up landmark tracks. Each test says what it proves.
import { describe, it, expect } from 'vitest'
import { cleanTrack } from '@trainingai/shared/workout/rep-check/landmarks'
import { buildDrivingSignal } from '@trainingai/shared/workout/rep-check/signal'
import { detectReps, MIN_RANGE_FRAC_OF_HEIGHT } from '@trainingai/shared/workout/rep-check/detect'
import { buildTrack, CLEAN_PRESS, FRAME, type TrackSpec } from './rep-check-fixtures'

function run(spec: TrackSpec) {
  const frames = cleanTrack(buildTrack(spec))
  const signal = buildDrivingSignal(frames, FRAME)
  const detection = detectReps(signal, { minRangePx: MIN_RANGE_FRAC_OF_HEIGHT * FRAME.heightPx })
  return { frames, signal, detection }
}

describe('rep detection', () => {
  it('counts each rep of a clean set once, a rise and a return', () => {
    const { detection } = run(CLEAN_PRESS)
    expect(detection.reps).toHaveLength(3)
    expect(detection.reps.every(r => r.readable)).toBe(true)
    expect(detection.incompleteTail).toBeNull()
  })

  it('finds reps about one period apart, so the boundaries are the movement and not noise', () => {
    const { detection } = run(CLEAN_PRESS)
    const starts = detection.reps.map(r => r.peak.tMs)
    expect(starts[1] - starts[0]).toBeGreaterThan(2800)
    expect(starts[1] - starts[0]).toBeLessThan(3200)
    expect(starts[2] - starts[1]).toBeGreaterThan(2800)
    expect(starts[2] - starts[1]).toBeLessThan(3200)
  })

  it('still counts three reps when the bar path carries pixel noise', () => {
    const { detection } = run({ ...CLEAN_PRESS, noise: 0.004, seed: 7 })
    expect(detection.reps).toHaveLength(3)
  })

  it('counts a plain up-and-back sine the same way', () => {
    const { detection } = run({
      shape: 'sine',
      reps: [
        { periodMs: 2500, rangeFrac: 0.25 },
        { periodMs: 2500, rangeFrac: 0.25 },
        { periodMs: 2500, rangeFrac: 0.25 },
        { periodMs: 2500, rangeFrac: 0.25 },
      ],
      noise: 0.003,
      seed: 3,
    })
    expect(detection.reps).toHaveLength(4)
  })

  it('bridges a short drop in visibility, so the rep is still counted and readable', () => {
    // 267 ms is four frames at 15 fps: under the 400 ms bridge.
    const { detection, signal } = run({ ...CLEAN_PRESS, hiddenWrists: [[2500, 2760]] })
    expect(signal.unread).toHaveLength(0)
    expect(detection.reps).toHaveLength(3)
    expect(detection.reps.every(r => r.readable)).toBe(true)
  })

  it('does not bridge a long drop: the stretch is reported unread and the rep it crosses is unreadable', () => {
    const { detection, signal } = run({ ...CLEAN_PRESS, hiddenWrists: [[4800, 6500]] })
    expect(signal.unread).toHaveLength(1)
    expect(signal.unread[0].toMs - signal.unread[0].fromMs).toBeGreaterThan(1500)
    expect(detection.reps.length).toBeLessThanOrEqual(3)
    expect(detection.reps.filter(r => !r.readable).length).toBeGreaterThanOrEqual(1)
    // Reps clear of the stretch are untouched.
    expect(detection.reps.filter(r => r.readable).length).toBeGreaterThanOrEqual(1)
  })

  it('does not count a rise at the end of the clip that never comes back', () => {
    const { detection } = run({
      shape: 'press',
      reps: [
        { periodMs: 3000, rangeFrac: 0.3 },
        { periodMs: 3000, rangeFrac: 0.3 },
      ],
      partialRep: { periodMs: 3000, rangeFrac: 0.3, fraction: 0.4 },
    })
    expect(detection.reps).toHaveLength(2)
    expect(detection.incompleteTail).not.toBeNull()
  })

  it('does not count a last rep that is cut off part-way down', () => {
    const { detection } = run({
      shape: 'press',
      reps: [
        { periodMs: 3000, rangeFrac: 0.3 },
        { periodMs: 3000, rangeFrac: 0.3 },
      ],
      partialRep: { periodMs: 3000, rangeFrac: 0.3, fraction: 0.6 },
    })
    expect(detection.reps).toHaveLength(2)
    expect(detection.incompleteTail).not.toBeNull()
  })

  it('leaves out a last rep that came back most of the way but not to the bottom, and names it partial', () => {
    // 0.81 through the rep the hands are about 20% of the range short of rest: past the 85% return,
    // short of the bottom band. Counting it would give the rep a cut range.
    const { detection } = run({
      shape: 'press',
      reps: [
        { periodMs: 3000, rangeFrac: 0.3 },
        { periodMs: 3000, rangeFrac: 0.3 },
      ],
      partialRep: { periodMs: 3000, rangeFrac: 0.3, fraction: 0.81 },
    })
    expect(detection.reps).toHaveLength(2)
    expect(detection.incompleteTail).not.toBeNull()
    expect(detection.incompleteTail?.kind).toBe('partial_return')
  })

  it('counts a last rep that came all the way back before the clip ended', () => {
    const { detection } = run({ ...CLEAN_PRESS, tailMs: 0 })
    expect(detection.reps).toHaveLength(3)
    expect(detection.incompleteTail).toBeNull()
  })

  it('finds no reps when the hands only wander a little', () => {
    // 0.02 of the frame height is well under the 0.06 minimum range.
    const { detection } = run({
      shape: 'sine',
      reps: [
        { periodMs: 2000, rangeFrac: 0.02 },
        { periodMs: 2000, rangeFrac: 0.02 },
        { periodMs: 2000, rangeFrac: 0.02 },
      ],
      noise: 0.002,
    })
    expect(detection.reps).toHaveLength(0)
    expect(detection.incompleteTail).toBeNull()
  })

  it('finds no reps in a steady rise, which has no return', () => {
    const { detection } = run({
      shape: 'sine',
      reps: [],
      partialRep: { periodMs: 40000, rangeFrac: 0.3, fraction: 0.5 },
    })
    expect(detection.reps).toHaveLength(0)
    expect(detection.incompleteTail).not.toBeNull()
  })

  it('times a rep from when the hands leave the bottom, so waiting before the first rep is not rep time', () => {
    const { detection } = run({ ...CLEAN_PRESS, leadMs: 4000 })
    const first = detection.reps[0]
    // The clip begins at rest, so there is no known arrival; and the rep is about the length of
    // the movement (drive, lockout, lowering is 75% of a 3 s cycle), not the 4 s wait.
    expect(first.bottomStartMs).toBeNull()
    expect(first.endMs - first.startMs).toBeGreaterThan(1800)
    expect(first.endMs - first.startMs).toBeLessThan(2600)
  })

  it('drops cycles quicker than the minimum rep time and says so', () => {
    const { detection } = run({
      shape: 'sine',
      reps: [
        { periodMs: 400, rangeFrac: 0.3 },
        { periodMs: 400, rangeFrac: 0.3 },
        { periodMs: 400, rangeFrac: 0.3 },
      ],
      fps: 30,
    })
    expect(detection.reps).toHaveLength(0)
    expect(detection.skipped.length).toBeGreaterThan(0)
    expect(detection.skipped.every(s => s.reason === 'too_fast')).toBe(true)
  })

  it('is deterministic and leaves the track alone', () => {
    const track = buildTrack({ ...CLEAN_PRESS, noise: 0.004, seed: 11 })
    const before = JSON.stringify(track)
    const a = detectReps(buildDrivingSignal(cleanTrack(track), FRAME), { minRangePx: 115 })
    const b = detectReps(buildDrivingSignal(cleanTrack(track), FRAME), { minRangePx: 115 })
    expect(a).toEqual(b)
    expect(JSON.stringify(track)).toBe(before)
  })

  it('returns nothing for an empty or one-frame track', () => {
    const empty = detectReps(buildDrivingSignal([], FRAME), { minRangePx: 115 })
    expect(empty.reps).toHaveLength(0)
    const one = detectReps(buildDrivingSignal(cleanTrack(buildTrack({ reps: [] , leadMs: 0, tailMs: 0 })).slice(0, 1), FRAME), { minRangePx: 115 })
    expect(one.reps).toHaveLength(0)
  })

  it('does not count a first rep the clip opened part-way through', () => {
    // Drop the first 500 ms of a 2.5 s sine rep: the clip starts already rising.
    const full = cleanTrack(buildTrack({ shape: 'sine', leadMs: 0, tailMs: 0, reps: [
      { periodMs: 2500, rangeFrac: 0.25 }, { periodMs: 2500, rangeFrac: 0.25 }, { periodMs: 2500, rangeFrac: 0.25 },
    ] })).filter(f => f.tMs >= 500)
    const d = detectReps(buildDrivingSignal(full, FRAME), { minRangePx: MIN_RANGE_FRAC_OF_HEIGHT * FRAME.heightPx })
    expect(d.reps).toHaveLength(2)
    expect(d.reps[0].peak.tMs).toBeGreaterThan(3500)
  })

  it('reports a too-fast looking rep over an unread stretch as unreadable, not as dropped', () => {
    const { detection } = run({ ...CLEAN_PRESS, hiddenWrists: [[4800, 6500]] })
    expect(detection.skipped).toHaveLength(0)
  })

  it('finds nothing when the minimum range is zero or negative, rather than treating noise as reps', () => {
    const signal = buildDrivingSignal(cleanTrack(buildTrack({ ...CLEAN_PRESS, noise: 0.004, seed: 2 })), FRAME)
    expect(detectReps(signal, { minRangePx: 0 }).reps).toHaveLength(0)
    expect(detectReps(signal, { minRangePx: -5 }).reps).toHaveLength(0)
  })

  it('counts a first rep when the clip is trimmed to just 130 ms of rest before it', () => {
    const full = cleanTrack(buildTrack({ shape: 'sine', leadMs: 130, tailMs: 600, reps: [
      { periodMs: 2500, rangeFrac: 0.25 }, { periodMs: 2500, rangeFrac: 0.25 },
    ] }))
    const d = detectReps(buildDrivingSignal(full, FRAME), { minRangePx: MIN_RANGE_FRAC_OF_HEIGHT * FRAME.heightPx })
    expect(d.reps).toHaveLength(2)
  })
})
