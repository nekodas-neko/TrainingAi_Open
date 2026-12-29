/**
 * #5196: when a new block can be started. Made-up rotations, walked one workout at a time over several
 * phase sets.
 */
import { describe, it, expect } from 'vitest'
import { blockFinished } from '@trainingai/shared/workout/program-phase-now'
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

/** Whether the card is up just after each workout. */
const upAfter = (walk: Workout[], cycles: number) =>
  walk.map((w, i) => blockFinished(walk.slice(0, i + 1), cycles, w.startedAt))
/** The workout counts at which it is up, as of each workout's own start. */
const shownAt = (walk: Workout[], cycles: number) => upAfter(walk, cycles).flatMap((up, i) => up ? [i + 1] : [])
const at = (sessionId: string, on: number): Workout => ({ sessionId, startedAt: day(on) })

describe('when a new block can be started (#5196)', () => {
  it.each([
    ['one', ['push', 'pull', 'push', 'push', 'pull', 'pull'], 6],
    ['two', ['push', 'pull', 'push', 'push', 'push', 'pull', 'pull'], 7],
  ])('waits for counts uneven by %s to come level', (_by, order, level) => {
    expect(shownAt(trained(order), 3)).toEqual([level])
  })

  it.each(Object.entries(SETS))('%s: never shows, hides and shows again', (_name, phases) => {
    const cycles = length(phases)
    const orders = {
      even: rounds(cycles + 2, 'push', 'pull', 'legs'),
      'extra push': ['push', ...rounds(cycles + 2, 'push', 'pull', 'legs')],
      'legs skipped now and then': rounds(2 * cycles, 'push', 'pull', 'legs', 'push', 'pull'),
      'arms added half way': [...rounds(2, 'push', 'pull', 'legs'), ...rounds(cycles + 2, 'arms', 'push', 'pull', 'legs')],
      'arms added after': [...rounds(cycles, 'push', 'pull', 'legs'), ...rounds(cycles, 'arms', 'push', 'pull', 'legs')],
    }
    for (const [label, order] of Object.entries(orders)) {
      const walk = trained(['push', 'pull', 'legs', ...order])
      // Just after each workout, and a fortnight and more later with nothing further trained.
      for (const gap of [0, 1, 13, 14, 90]) {
        const up = walk.map((w, i) => blockFinished(walk.slice(0, i + 1), cycles, new Date(w.startedAt.getTime() + gap * 86_400_000)))
        expect(up.indexOf(true), `${label}, ${gap} days on`).toBeGreaterThanOrEqual(0)
        expect(up.slice(up.indexOf(true)).every(Boolean), `${label}, ${gap} days on`).toBe(true)
      }
    }
  })

  it('is due exactly 14 days after the first session did its last cycle', () => {
    const walk = [at('push', 0), at('pull', 1), at('push', 2), at('push', 4)]
    const due = day(18).getTime()
    expect(blockFinished(walk, 3, new Date(due - 1))).toBe(false)
    expect(blockFinished(walk, 3, new Date(due))).toBe(true)
    // Later workouts of the others do not move it.
    expect(blockFinished([...walk, at('pull', 17)], 3, new Date(due))).toBe(true)
  })

  it('does not hold on for a session trained every second week, or one dropped', () => {
    const slow = [...trained(rounds(3, 'push', 'pull')), at('legs', 1)].concat(at('legs', 15))
    expect(blockFinished(slow, 3, day(22))).toBe(true)
    const dropped = [at('legs', 0), ...[2, 4, 6].map(d => at('push', d)), ...[3, 5, 7].map(d => at('pull', d))]
    expect(blockFinished(dropped, 3, day(19))).toBe(false)
    expect(blockFinished(dropped, 3, day(20))).toBe(true)
  })

  it('a session added before the finish does not hold it past the 14 days', () => {
    const walk = trained([...rounds(2, 'push', 'pull'), 'arms', 'push', 'pull'])
    const firstDone = walk[5].startedAt.getTime()
    expect(blockFinished(walk, 3, walk[6].startedAt)).toBe(false)
    expect(blockFinished(walk, 3, new Date(firstDone + 14 * 86_400_000))).toBe(true)
  })

  it('a session added after the finish changes nothing', () => {
    const walk = trained([...rounds(3, 'push', 'pull'), 'arms'])
    expect(blockFinished(walk, 3, walk[6].startedAt)).toBe(true)
  })

  it('a long break before the finish: nothing until a session has done its last cycle', () => {
    const half = trained(rounds(2, 'push', 'pull'))
    expect(blockFinished(half, 3, day(200))).toBe(false)
    const back = [...half, at('push', 200)]
    expect(blockFinished(back, 3, day(213))).toBe(false)
    expect(blockFinished(back, 3, day(214))).toBe(true)
  })

  it('a long break after the finish: it stays', () => {
    const done = trained(rounds(3, 'push', 'pull', 'legs'))
    expect(blockFinished(done, 3, day(400))).toBe(true)
    expect(blockFinished([...done, at('push', 400)], 3, day(400))).toBe(true)
  })

  it('reads the workouts in time order, whatever order they arrive in', () => {
    const walk = trained(['push', 'pull', 'push', 'pull', 'arms'])
    expect(blockFinished([...walk].reverse(), 2, walk[4].startedAt)).toBe(true)
  })

  it('needs a workout and a block with some length', () => {
    expect(blockFinished([], 3, day(0))).toBe(false)
    expect(blockFinished(trained(['push']), 0, day(0))).toBe(false)
  })
})
