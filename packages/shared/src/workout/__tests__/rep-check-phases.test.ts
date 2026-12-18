// Phases of each rep: dip, drive, lockout, lowering for a press shape; up and down for any other.
import { describe, it, expect } from 'vitest'
import { cleanTrack } from '@trainingai/shared/workout/rep-check/landmarks'
import { buildDrivingSignal } from '@trainingai/shared/workout/rep-check/signal'
import { detectReps, MIN_RANGE_FRAC_OF_HEIGHT } from '@trainingai/shared/workout/rep-check/detect'
import { DIP_MAX_PAUSE_MS, repPhases } from '@trainingai/shared/workout/rep-check/phases'
import type { RepShape } from '@trainingai/shared/workout/rep-check/profile'
import { buildTrack, CLEAN_PRESS, FRAME, type TrackSpec } from './rep-check-fixtures'

function phasesOf(spec: TrackSpec, shape: RepShape) {
  const signal = buildDrivingSignal(cleanTrack(buildTrack(spec)), FRAME)
  const detection = detectReps(signal, { minRangePx: MIN_RANGE_FRAC_OF_HEIGHT * FRAME.heightPx })
  return detection.reps.map(rep => repPhases(rep, signal.samples, detection.bandPx, shape))
}

describe('press phases', () => {
  it('names dip, drive, lockout, lowering in that order for every rep', () => {
    for (const phases of phasesOf(CLEAN_PRESS, 'overhead_press')) {
      expect(phases.map(p => p.name)).toEqual(['dip', 'drive', 'lockout', 'lowering'])
    }
  })

  it('tiles each rep: every phase starts where the one before it ended, and none runs backwards', () => {
    for (const phases of phasesOf({ ...CLEAN_PRESS, noise: 0.003, seed: 5 }, 'overhead_press')) {
      for (let i = 1; i < phases.length; i++) expect(phases[i].fromMs).toBe(phases[i - 1].toMs)
      for (const p of phases) {
        expect(p.durationMs).toBeGreaterThanOrEqual(0)
        expect(p.toMs - p.fromMs).toBeCloseTo(p.durationMs, 6)
      }
    }
  })

  it('puts the longest phase in the slow lowering and a real hold in the lockout', () => {
    // The fixture drives for 20% of a rep, holds the top for 15%, lowers for 40%.
    const [, second] = phasesOf(CLEAN_PRESS, 'overhead_press')
    const by = Object.fromEntries(second.map(p => [p.name, p.durationMs]))
    expect(by.lowering).toBeGreaterThan(by.drive)
    expect(by.lowering).toBeGreaterThan(by.lockout)
    expect(by.lockout).toBeGreaterThan(250)
    expect(by.drive).toBeGreaterThan(300)
  })

  it('does not measure the dip of a first rep in a clip that starts at rest, and says so', () => {
    const [first] = phasesOf(CLEAN_PRESS, 'overhead_press')
    expect(first[0]).toMatchObject({ name: 'dip', measured: false, durationMs: 0 })
  })

  it('treats the 978 ms pause at the bottom of the clean set as rest, not as the next rep\'s dip', () => {
    // The clean fixture sits at the bottom for 978 ms before each later rep, over the 600 ms limit.
    const [, second, third] = phasesOf(CLEAN_PRESS, 'overhead_press')
    for (const phases of [second, third]) {
      expect(phases[0]).toMatchObject({ name: 'dip', measured: false, durationMs: 0 })
    }
    expect(DIP_MAX_PAUSE_MS).toBe(600)
  })

  it('measures the dip when the pause before the drive is short enough to be the dip itself', () => {
    const quick: TrackSpec = {
      shape: 'press',
      reps: Array.from({ length: 3 }, () => ({ periodMs: 1600, rangeFrac: 0.3 })),
    }
    const [, second] = phasesOf(quick, 'overhead_press')
    expect(second[0].measured).toBe(true)
    expect(second[0].durationMs).toBeGreaterThan(0)
    expect(second[0].durationMs).toBeLessThanOrEqual(DIP_MAX_PAUSE_MS)
  })
})

describe('generic up/down phases', () => {
  const spec: TrackSpec = {
    shape: 'sine',
    reps: [
      { periodMs: 2500, rangeFrac: 0.25 },
      { periodMs: 2500, rangeFrac: 0.25 },
      { periodMs: 2500, rangeFrac: 0.25 },
    ],
  }

  it('gives any other lift an up phase then a down phase', () => {
    const all = phasesOf(spec, 'up_down')
    expect(all).toHaveLength(3)
    for (const phases of all) expect(phases.map(p => p.name)).toEqual(['up', 'down'])
  })

  it('splits a symmetric rise and return into two similar halves that meet at the peak', () => {
    for (const [up, down] of phasesOf(spec, 'up_down')) {
      expect(down.fromMs).toBe(up.toMs)
      expect(Math.abs(up.durationMs - down.durationMs)).toBeLessThan(0.2 * (up.durationMs + down.durationMs))
    }
  })
})
