import { describe, expect, it } from 'vitest'
import { PHASE_LABELS, PHASE_LONG_LABELS, lastTrainedLabel, phaseLabel, phaseLongLabel, storedPhaseName } from '../status-labels'
import { explainExerciseChoice } from '../explain'
import { aiDynamicFallbackPhaseStatus } from '../../workout/session-data'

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
    expect(phaseLongLabel('accumulation')).toBe('Build')
    expect(phaseLongLabel('intensification')).toBe('Intensify')
    expect(phaseLongLabel('something-older')).toBe('something-older')
    expect(PHASE_LABELS.accumulation).toBe('Build')
  })
})

// #4227: the plain names, in both maps and in the screens that used to capitalise the stored id.
describe('the plain phase names', () => {
  it('calls the three phases Build, Intensify and Peak, and leaves Baseline and Deload', () => {
    const ids = ['baseline', 'accumulation', 'intensification', 'realisation', 'deload']
    const names = ['Baseline', 'Build', 'Intensify', 'Peak', 'Deload']
    expect(ids.map(phaseLabel)).toEqual(names)
    expect(ids.map(phaseLongLabel)).toEqual(names)
  })

  it('names a phase the same way in an explanation and in a fallback phase status', () => {
    const lines = explainExerciseChoice({ phase: 'realisation', role: 'primary', rm1Trend: 'flat', rm1ChangeKg: 0 } as never)
    expect(lines[0]).toMatch(/^Peak phase — /)
    expect(aiDynamicFallbackPhaseStatus({ phase: 'accumulation', sessionsInPhase: 1 }).phase.name).toBe('Build')
  })
})

describe('a stored phase name as it is shown', () => {
  it('reads a default name as its plain word', () => {
    expect(['Accumulation', 'Intensification', 'Realisation', 'Peak', 'Deload', 'Testing'].map(storedPhaseName))
      .toEqual(['Build', 'Intensify', 'Peak', 'Peak', 'Deload', 'Testing'])
  })

  it('leaves a name a person typed alone', () => {
    expect(['accumulation', 'Accumulation 2', 'My block', 'toString'].map(storedPhaseName))
      .toEqual(['accumulation', 'Accumulation 2', 'My block', 'toString'])
  })
})
