import { describe, expect, it } from 'vitest'
import { PHASE_LABELS, PHASE_LONG_LABELS, lastTrainedLabel, phaseLongLabel } from '../status-labels'

describe('lastTrainedLabel', () => {
  it('says Yesterday, never "1 days ago"', () => {
    expect(lastTrainedLabel(1)).toBe('Yesterday')
    expect(lastTrainedLabel(0)).toBe('Trained today')
    expect(lastTrainedLabel(5)).toBe('5d ago')
    expect(lastTrainedLabel(null)).toBe('Never trained')
  })

  it('has a label for every phase the engine writes', () => {
    expect(Object.keys(PHASE_LABELS).sort()).toEqual(
      ['accumulation', 'baseline', 'deload', 'intensification', 'realisation'],
    )
  })
})

describe('phaseLongLabel', () => {
  it('writes every phase out and leaves the short labels alone', () => {
    expect(Object.keys(PHASE_LONG_LABELS).sort()).toEqual(Object.keys(PHASE_LABELS).sort())
    expect(phaseLongLabel('accumulation')).toBe('Accumulation')
    expect(phaseLongLabel('intensification')).toBe('Intensification')
    expect(phaseLongLabel('something-older')).toBe('something-older')
    expect(PHASE_LABELS.accumulation).toBe('Accum.')
  })
})
