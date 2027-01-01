// #5365, #5366: a block's weeks shared between its phases, and a phase set fitted to a program's length.
import { describe, expect, it } from 'vitest'
import { BLOCK_WEEKS_MAX, BLOCK_WEEKS_MIN, blockPhaseWeeks, fitPhaseCycles } from '../block-length'
import { PROGRAM_PHASE_CAP_WEEKS, loadPhaseWindows } from '../program-phase'
import { phaseFloors } from '../prompt'

const split = (weeks: number) => {
  const w = blockPhaseWeeks(weeks)!
  return [w.accumulation, w.intensification, w.realisation, w.deload]
}

describe('blockPhaseWeeks', () => {
  it.each([
    [6, [2, 2, 1, 1]], [8, [3, 3, 1, 1]], [10, [4, 3, 2, 1]], [12, [5, 4, 2, 1]],
  ])('%i weeks is the split the owner chose', (weeks, expected) => expect(split(weeks)).toEqual(expected))

  it('adds up to the length, with a week or more in every phase', () => {
    for (let weeks = BLOCK_WEEKS_MIN; weeks <= BLOCK_WEEKS_MAX; weeks++) {
      expect(split(weeks).reduce((a, b) => a + b), `${weeks}`).toBe(weeks)
      expect(Math.min(...split(weeks)), `${weeks}`).toBeGreaterThanOrEqual(1)
    }
  })

  it('is the built-in windows at its longest', () => {
    expect(blockPhaseWeeks(BLOCK_WEEKS_MAX)).toEqual(PROGRAM_PHASE_CAP_WEEKS)
  })

  it('is nothing for no length, or one outside the limits', () => {
    for (const weeks of [null, undefined, 0, 3, 15, 8.5, NaN]) expect(blockPhaseWeeks(weeks)).toBeNull()
  })

  it('never leaves a phase a floor above its window', () => {
    const windows = blockPhaseWeeks(8)!
    expect(phaseFloors(windows)).toEqual({ accumulation: 3, intensification: 3, realisation: 1, deload: 1 })
  })
})

describe('the windows an AI-planned program is held to', () => {
  const set = { listProgramPhases: async () => [
    { id: 'a', phaseSetId: 's', position: 0, name: 'Build', durationCycles: 5, phaseType: 'normal' as const },
  ] }

  it('are the chosen block, before the phase set it may still carry', async () => {
    expect(await loadPhaseWindows(set, 'u', 'p', { blockWeeks: 8 })).toEqual(blockPhaseWeeks(8))
  })

  it.each([undefined, null])('are the phase set when no length is chosen (%s)', async blockWeeks => {
    expect(await loadPhaseWindows(set, 'u', 'p', { blockWeeks })).toEqual({ accumulation: 5 })
  })
})

describe('fitPhaseCycles', () => {
  const stock = [4, 3, 2, 1, 1].map((durationCycles, i) => ({ durationCycles, phaseType: ['normal', 'normal', 'normal', 'testing', 'deload'][i] }))

  it('leaves a set that already fits alone', () => expect(fitPhaseCycles(stock, 11)).toEqual([4, 3, 2, 1, 1]))

  it('shortens and lengthens the working phases in proportion, never the test or the deload', () => {
    expect(fitPhaseCycles(stock, 8)).toEqual([3, 2, 1, 1, 1])
    expect(fitPhaseCycles(stock, 16)).toEqual([6, 5, 3, 1, 1])
  })

  it('adds up to the length whenever the phases can', () => {
    for (let total = 5; total <= 52; total++) {
      const fitted = fitPhaseCycles(stock, total)
      expect(fitted.reduce((a, b) => a + b), `${total}`).toBe(total)
      expect(Math.min(...fitted), `${total}`).toBeGreaterThanOrEqual(1)
    }
    const uneven = [{ durationCycles: 20 }, { durationCycles: 1 }, { durationCycles: 1 }, { durationCycles: 1 }]
    for (let total = 4; total <= 30; total++) expect(fitPhaseCycles(uneven, total).reduce((a, b) => a + b), `${total}`).toBe(total)
  })

  it('goes no shorter than a week a phase, keeps a phase of 0, and copes with nothing to fit', () => {
    expect(fitPhaseCycles(stock, 4)).toEqual([1, 1, 1, 1, 1])
    expect(fitPhaseCycles([{ durationCycles: 4, phaseType: 'normal' }, { durationCycles: 0, phaseType: 'accessory' }], 6)).toEqual([6, 0])
    expect(fitPhaseCycles([{ durationCycles: 1, phaseType: 'deload' }], 8)).toEqual([1])
    expect(fitPhaseCycles([], 8)).toEqual([])
  })
})
