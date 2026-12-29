/**
 * #5196: when every session being trained has finished the block. Made-up rotations, walked one workout at a
 * time over several phase sets.
 */
import { describe, it, expect } from 'vitest'
import { blockFinished } from '@trainingai/shared/workout/program-phase-now'
import { getCurrentPhase } from '@trainingai/shared/phase-engine'
import type { ProgramPhase, ProgramPhaseType } from '@trainingai/shared/types/program'

type Workout = { sessionId: string; startedAt: Date }
const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000)
/** One workout every other day, in the order given. */
const trained = (order: string[]): Workout[] => order.map((sessionId, i) => ({ sessionId, startedAt: day(2 * i) }))
const rounds = (n: number, ...sessions: string[]) => Array.from({ length: n }, () => sessions).flat()

const phaseSet = (rows: [ProgramPhaseType, number][]): ProgramPhase[] =>
  rows.map(([phaseType, durationCycles], position) => ({ id: `p${position}`, phaseSetId: 's', position, name: phaseType, phaseType, durationCycles }))
const SETS = {
  'build 2, deload 1': phaseSet([['normal', 2], ['deload', 1], ['accessory', 0]]),
  'base, build, deload': phaseSet([['baseline', 1], ['normal', 3], ['deload', 1]]),
  'build, deload, max': phaseSet([['normal', 2], ['deload', 1], ['testing', 1]]),
}
const length = (phases: ProgramPhase[]) => phases.reduce((n, p) => n + p.durationCycles, 0)

/** The sessions trained recently enough to count, with how many workouts each has. */
function counting(done: Workout[]) {
  const newest = Math.max(...done.map(w => w.startedAt.getTime()))
  const ids = [...new Set(done.map(w => w.sessionId))].filter(id =>
    done.some(w => w.sessionId === id && newest - w.startedAt.getTime() <= 28 * 86_400_000))
  return ids.map(id => ({ id, count: done.filter(w => w.sessionId === id).length }))
}

/** The workout counts, after each workout, at which the card is up. */
function shownAt(workouts: Workout[], cycles: number) {
  return workouts.map((_, i) => i + 1).filter(n => blockFinished(workouts.slice(0, n), cycles))
}

describe('when the block is finished (#5196)', () => {
  it('waits for the slowest session, so an extra one does not bring it early or take it away', () => {
    // The review's case: Build 2, Deload 1, one extra Push.
    const walk = trained(['push', 'pull', 'push', 'push', 'pull', 'pull', 'push', 'pull'])
    expect(shownAt(walk, 3)).toEqual([6, 7, 8])
  })

  it.each(Object.entries(SETS))('%s: rotations with extra and skipped sessions', (_name, phases) => {
    const cycles = length(phases)
    const orders = {
      even: rounds(cycles + 2, 'push', 'pull', 'legs'),
      'extra push': ['push', ...rounds(cycles + 2, 'push', 'pull', 'legs')],
      'one day heavy': rounds(cycles + 2, 'push', 'push', 'pull', 'legs'),
      'legs skipped now and then': rounds(2 * cycles, 'push', 'pull', 'legs', 'push', 'pull'),
    }
    for (const [label, order] of Object.entries(orders)) {
      // Everyone has started once in the first round, as in a rotation.
      const walk = trained(['push', 'pull', 'legs', ...order])
      const at = shownAt(walk, cycles)
      expect(at.length, label).toBeGreaterThan(0)
      // Once up it stays up.
      expect(at, label).toEqual(walk.map((_, i) => i + 1).filter(n => n >= at[0]))
      // No session that counts has a phase left, the deload included.
      for (const { id, count } of counting(walk.slice(0, at[0]))) {
        expect(getCurrentPhase(phases, 1, count).blockComplete, `${label}: ${id}`).toBe(true)
      }
    }
  })

  it('leaves a dropped session behind, measured against the newest workout', () => {
    // Legs once, then not again: after four weeks of the others it no longer holds the offer.
    const walk = trained(['legs', ...rounds(12, 'push', 'pull')])
    const at = shownAt(walk, 3)
    expect(at[0]).toBe(16) // day 30: Legs' one workout, on day 0, is more than 28 days old
    expect(at).toEqual(walk.map((_, i) => i + 1).filter(n => n >= at[0]))
  })

  it('is not changed by a break from everything', () => {
    const done = trained(rounds(3, 'push', 'pull', 'legs'))
    const afterBreak = [...done, { sessionId: 'push', startedAt: day(200) }]
    expect(blockFinished(done, 3)).toBe(true)
    expect(blockFinished(afterBreak, 3)).toBe(true)
    const half = trained(rounds(2, 'push', 'pull', 'legs'))
    expect(blockFinished(half, 3)).toBe(false)
  })

  it('a session added late holds it until it has run its own phases', () => {
    // Arms joins before the others are done; its third workout is the 11th.
    const walk = trained([...rounds(2, 'push', 'pull'), 'arms', ...rounds(3, 'push', 'pull', 'arms')])
    expect(shownAt(walk, 3)[0]).toBe(11)
  })

  it('a session first trained, or taken up again, after the offer holds it until caught up', () => {
    const added = trained([...rounds(3, 'push', 'pull'), ...rounds(3, 'arms', 'push')])
    expect(shownAt(added, 3)).toEqual([6, 11, 12])
    const back: Workout[] = [...trained(['legs', ...rounds(10, 'push', 'pull')]), { sessionId: 'legs', startedAt: day(45) }]
    expect(blockFinished(back.slice(0, -1), 3)).toBe(true)
    expect(blockFinished(back, 3)).toBe(false)
  })

  it('needs a workout and a block with some length', () => {
    expect(blockFinished([], 3)).toBe(false)
    expect(blockFinished(trained(['push']), 0)).toBe(false)
  })
})
