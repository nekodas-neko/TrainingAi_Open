import { describe, it, expect } from 'vitest'
import { buildTransitionRationale } from '../transition-rationale'
import { intensityZone } from '../prompt'
import { phaseFloors } from '../prompt'
import { effectivePhaseWindows, phaseWindowsFromSet } from '../program-phase'
import { canAutoApplyTransition } from '../phase-guards'
import { sessionRm1Trend } from '../generate-prescription'

describe('buildTransitionRationale', () => {
  const evidence = { trainingWeeksInPhase: 5, rm1Trend: 'up' as const, rpeDelta: -0.3 }

  it('quotes the eligibility floor the engine actually gates on', () => {
    const text = buildTransitionRationale('accumulation', 'intensification', 'powerbuilding', evidence)!
    expect(text).toContain('5 training weeks of accumulation for the program')
    expect(text).toContain('eligibility floor 4')
    expect(text).toContain('threshold ≤ +0.3')
  })

  it('a 3-week accumulation window prints floor 3, the one the prompt states, not 4', () => {
    const windows = effectivePhaseWindows({ windows: phaseWindowsFromSet([
      { position: 0, durationCycles: 3, phaseType: 'normal' }, { position: 1, durationCycles: 3, phaseType: 'normal' },
    ]) })
    const floorWeeks = phaseFloors(windows).accumulation
    expect(floorWeeks).toBe(3)
    const text = buildTransitionRationale('accumulation', 'intensification', 'powerbuilding', { ...evidence, trainingWeeksInPhase: 3, floorWeeks })!
    expect(text).toContain('(eligibility floor 3)')
    expect(text).not.toContain('eligibility floor 4')
  })

  it('with no floor passed (no phase set) the text is the built-in floors, as on main', () => {
    expect(buildTransitionRationale('intensification', 'realisation', 'powerbuilding', evidence)!).toContain('eligibility floor 3')
    expect(buildTransitionRationale('intensification', 'realisation', 'powerbuilding', evidence)!).toContain('threshold ≤ +0.5')
  })

  it('quotes the real load zones for the goal, not hardcoded numbers', () => {
    const from = intensityZone('powerbuilding', 'accumulation')
    const to = intensityZone('powerbuilding', 'intensification')
    const text = buildTransitionRationale('accumulation', 'intensification', 'powerbuilding', evidence)!
    expect(text).toContain(`${from.pctMin}–${from.pctMax}%`)
    expect(text).toContain(`${to.pctMin}–${to.pctMax}%`)
  })

  it('renders a positive RPE delta with an explicit sign', () => {
    const text = buildTransitionRationale('accumulation', 'intensification', 'strength', {
      ...evidence, rpeDelta: 0.2,
    })!
    expect(text).toContain('+0.2')
  })

  it('states the physiological mechanism, not just the numbers', () => {
    const text = buildTransitionRationale('intensification', 'realisation', 'strength', {
      trainingWeeksInPhase: 3, rm1Trend: 'flat', rpeDelta: 0.1,
    })!
    expect(text).toContain('fitness-fatigue')
    expect(text.length).toBeGreaterThan(200)
  })

  it('omits signals that are unavailable rather than inventing them', () => {
    const text = buildTransitionRationale('accumulation', 'intensification', 'strength', {
      trainingWeeksInPhase: 4, rm1Trend: null, rpeDelta: null,
    })!
    expect(text).not.toContain('1RM trending')
    expect(text).not.toContain('RPE running')
    expect(text).toContain('4 training weeks of accumulation for the program')
  })

  it('never claims a direction the lifts do not support', () => {
    const text = buildTransitionRationale('accumulation', 'intensification', 'strength', {
      ...evidence, rm1Trend: 'down',
    })!
    expect(text).toContain('trending down')
    expect(text).not.toContain('trending up')
  })

  it('#4258: "you met every criterion" only when each criterion held', () => {
    const met = buildTransitionRationale('accumulation', 'intensification', 'strength', evidence)!
    expect(met).toContain('you met every criterion for this transition')
    const rpeHigh = buildTransitionRationale('accumulation', 'intensification', 'strength', { ...evidence, rpeDelta: 1.2 })!
    expect(rpeHigh).not.toContain('met every criterion')
    expect(rpeHigh).toContain('not every criterion held: the RPE threshold did not hold')
    expect(rpeHigh).toContain('RPE running +1.2 vs expected (threshold ≤ +0.3)')
    const early = buildTransitionRationale('accumulation', 'intensification', 'strength', { ...evidence, trainingWeeksInPhase: 2, rm1Trend: 'down' })!
    expect(early).toContain('not every criterion held: the eligibility floor and the 1RM trend did not hold')
  })

  it('#4258: a move the phase window forced says the window ended', () => {
    const text = buildTransitionRationale('accumulation', 'intensification', 'strength', { ...evidence, rpeDelta: 1.2, windowEnded: true })!
    expect(text).toContain("the phase's window ended")
    expect(text).not.toContain('met every criterion')
  })

  it('#4258: a criterion with no reading is not claimed, and untested transitions do not say "every criterion"', () => {
    const none = buildTransitionRationale('accumulation', 'intensification', 'strength', { trainingWeeksInPhase: 5, rm1Trend: null, rpeDelta: null })!
    expect(none).not.toContain('met every criterion')
    expect(none).toContain('the RPE threshold and the 1RM trend had no reading')
    const restart = buildTransitionRationale('deload', 'accumulation', 'strength', { trainingWeeksInPhase: 2, rm1Trend: 'flat', rpeDelta: null })!
    expect(restart).not.toContain('met every criterion')
  })

  it('returns null for a phase with no documented mechanism', () => {
    expect(buildTransitionRationale('accumulation', 'baseline', 'strength', evidence)).toBeNull()
  })

  it('covers deload→accumulation, the cycle restart', () => {
    const text = buildTransitionRationale('deload', 'accumulation', 'powerbuilding', {
      trainingWeeksInPhase: 2, rm1Trend: 'flat', rpeDelta: null,
    })!
    expect(text).toContain('dissipated accumulated fatigue')
    // No documented floor for this transition — it must not fabricate one.
    expect(text).not.toContain('eligibility floor')
  })
})

describe('canAutoApplyTransition — which transitions may skip the lifter', () => {
  it('allows a transition the model itself asked for', () => {
    expect(canAutoApplyTransition(
      'transition_recommended', 'intensification',
      'transition_recommended', 'intensification',
    )).toBe(true)
  })

  it('refuses a ceiling-forced transition — the loads are still the old phase’s', () => {
    // Model said "stay" in accumulation; the program cap (applyProgramPhaseCap) rewrote the result.
    expect(canAutoApplyTransition(
      'stay', 'accumulation',
      'transition_recommended', 'intensification',
    )).toBe(false)
  })

  it('refuses when the model asked for a DIFFERENT phase than the guards settled on', () => {
    expect(canAutoApplyTransition(
      'transition_recommended', 'intensification',
      'transition_recommended', 'deload',
    )).toBe(false)
  })

  it('refuses every non-transition action, including deloads', () => {
    expect(canAutoApplyTransition('deload_recommended', 'deload', 'deload_recommended', 'deload')).toBe(false)
    expect(canAutoApplyTransition('stay', 'accumulation', 'stay', 'accumulation')).toBe(false)
    expect(canAutoApplyTransition('rest_day_recommended', 'accumulation', 'rest_day_recommended', 'accumulation')).toBe(false)
    expect(canAutoApplyTransition('session_swap_recommended', 'accumulation', 'session_swap_recommended', 'accumulation')).toBe(false)
  })

  it('refuses a realisation-ceiling-forced deload (model wanted to stay)', () => {
    expect(canAutoApplyTransition('stay', 'realisation', 'transition_recommended', 'deload')).toBe(false)
  })
})

describe('#4258 review: honest leads', () => {
  it('a move into accumulation or the deload does not claim a minimum of weeks it never tested', () => {
    const toAcc = buildTransitionRationale('deload', 'accumulation', 'powerbuilding', { trainingWeeksInPhase: 1, rm1Trend: 'flat', rpeDelta: null })!
    expect(toAcc).toContain('the phase moved on')
    expect(toAcc).not.toContain('minimum weeks')
  })

  it('with no 1RM reading into realisation the lead never says every criterion held', () => {
    const text = buildTransitionRationale('intensification', 'realisation', 'powerbuilding', { trainingWeeksInPhase: 4, rm1Trend: null, rpeDelta: -0.5 })!
    expect(text).toContain('the 1RM trend had no reading')
    expect(text).not.toContain('you met every criterion')
  })
})

describe('sessionRm1Trend', () => {
  it('is null when no lift has a reading, so "flat" is never claimed', () => {
    expect(sessionRm1Trend([{ rm1Trend: 'flat', latest1rm: null }, { rm1Trend: 'flat' }])).toBeNull()
    expect(sessionRm1Trend([])).toBeNull()
  })
  it('is the majority of the lifts, and flat when one lift holds a reading that is level', () => {
    expect(sessionRm1Trend([{ rm1Trend: 'up' }, { rm1Trend: 'up' }, { rm1Trend: 'down' }])).toBe('up')
    expect(sessionRm1Trend([{ rm1Trend: 'flat', latest1rm: 100 }, { rm1Trend: 'flat' }])).toBe('flat')
  })
})
