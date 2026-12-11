/**
 * #3901 item 2 (owner, 20 Nov): the prompt's #3819 eligibility floors never exceed their phase's window.
 * No model call: this reads the system prompt text only.
 */
import { describe, it, expect } from 'vitest'
import { buildSystemPrompt, phaseFloors, PHASE_FLOOR_WEEKS } from '../prompt'
import { effectivePhaseWindows, PROGRAM_PHASE_CAP_WEEKS, phaseWindowsFromSet } from '../program-phase'

const floorLines = (prompt: string) => prompt.split('\n').filter(l => /^- (accumulation|intensification|realisation|deload)→/.test(l))

describe('the phase floors', () => {
  it('are 4, 3, 2 and 1 weeks today', () => {
    expect(PHASE_FLOOR_WEEKS).toEqual({ accumulation: 4, intensification: 3, realisation: 2, deload: 1 })
  })

  it('with no windows, or the built-in ones, the prompt is byte-identical', () => {
    const base = buildSystemPrompt('strength')
    expect(buildSystemPrompt('strength', null)).toBe(base)
    expect(buildSystemPrompt('strength', {})).toBe(base)
    expect(buildSystemPrompt('strength', PROGRAM_PHASE_CAP_WEEKS)).toBe(base)
    expect(buildSystemPrompt('strength', effectivePhaseWindows({ windows: {} }))).toBe(base)
    expect(floorLines(base)).toEqual([
      '- accumulation→intensification: eligible from 4+ training weeks in phase, RPE delta ≤+0.3, 1RM trending up',
      '- intensification→realisation: eligible from 3+ training weeks, RPE delta ≤+0.5, 1RM flat or up',
      '- realisation→deload: always after 2 training weeks',
      '- deload→accumulation: after 1 training week with low soreness',
    ])
  })

  it('a window of 2 gives a floor of at most 2', () => {
    const floors = phaseFloors({ accumulation: 2, intensification: 2, realisation: 2, deload: 1 })
    expect(floors).toEqual({ accumulation: 2, intensification: 2, realisation: 2, deload: 1 })
    for (const k of Object.keys(floors) as (keyof typeof floors)[]) expect(floors[k]).toBeLessThanOrEqual(2)
  })

  it('a 4/3/2/1 set leaves every floor as it is: none is above its window', () => {
    const windows = effectivePhaseWindows({ windows: phaseWindowsFromSet([
      { position: 0, durationCycles: 4, phaseType: 'normal' }, { position: 1, durationCycles: 3, phaseType: 'normal' },
      { position: 2, durationCycles: 2, phaseType: 'peak' }, { position: 3, durationCycles: 1, phaseType: 'deload' },
    ]) })
    expect(buildSystemPrompt('strength', windows)).toBe(buildSystemPrompt('strength'))
  })

  it('a short window shows in the prompt text, in the singular where it is one week', () => {
    const lines = floorLines(buildSystemPrompt('strength', { accumulation: 2, intensification: 1, realisation: 1 }))
    expect(lines[0]).toContain('eligible from 2+ training weeks')
    expect(lines[1]).toContain('eligible from 1+ training weeks')
    expect(lines[2]).toBe('- realisation→deload: always after 1 training week')
    expect(lines[3]).toContain('after 1 training week with')
  })

  it('never goes under one week, whatever the window says', () => {
    expect(phaseFloors({ accumulation: 0, deload: -3 })).toEqual({ accumulation: 1, intensification: 3, realisation: 2, deload: 1 })
  })
})
