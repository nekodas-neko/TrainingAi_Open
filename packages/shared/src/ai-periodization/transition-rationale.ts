import { phaseLongLabel } from './status-labels'
import { intensityZone, PHASE_FLOOR_WEEKS } from '@trainingai/shared/ai-periodization/prompt'
import type { PeriodizationPhase } from '@trainingai/shared/types/ai-periodization'

// Deterministic, evidence-cited rationale for an automatically applied phase transition.
//
// An auto-applied transition changes the load the lifter is about to put on the bar without
// them pressing anything, so it has to justify itself with the actual numbers that triggered
// it and the training-science reason those numbers mean what they mean. The model's own
// `reasoning` string is not sufficient: it is free text, it varies run to run, and it cannot
// be relied on to quote a threshold correctly. This is built in code from the same constants
// the engine gates on, so the explanation and the decision can never disagree.

export interface TransitionEvidence {
  /** The program's training weeks in the phase being left (#3766). */
  trainingWeeksInPhase: number
  rm1Trend: 'up' | 'flat' | 'down' | null
  rpeDelta: number | null
  /** #3901: the eligibility floor of the phase being left, in weeks, as the prompt states it
   *  (`phaseFloors(heldPhaseWindows(view))`). Omitted, it is the built-in `PHASE_FLOOR_WEEKS`. */
  floorWeeks?: number
  /**
   * #4258: the move was forced by the phase's window running out, not chosen on the signals. Then the
   * criteria are not what moved the plan, so the text says the window ended and never "you met every
   * criterion".
   */
  windowEnded?: boolean
}

// The RPE ceiling of each transition's eligibility rule (prompt.ts). The week floor is not held here:
// it is `PHASE_FLOOR_WEEKS` for the phase being left, or the clamped one passed in through the evidence,
// so the rationale and the prompt cannot disagree.
const MAX_RPE_DELTA: Record<string, number> = { intensification: 0.3, realisation: 0.5 }

// Why each transition is the right move physiologically. Phrased as mechanism, not slogan —
// the lifter is being asked to trust an automatic decision, so it states what the previous
// block bought and what the next one converts it into.
const MECHANISM: Record<string, string> = {
  intensification:
    'The Build phase builds work capacity and muscle cross-sectional area through volume at ' +
    'submaximal loads. Once strength is still climbing while perceived effort holds steady or ' +
    'falls, that stimulus has stopped being maximally productive — the tissue has adapted to it. ' +
    'Intensify raises load and cuts reps to convert accumulated size and work capacity ' +
    'into force production (neural drive, rate coding, intermuscular coordination), with volume ' +
    'reduced so the higher intensity does not outrun recovery.',
  realisation:
    'The Intensify phase has built the ability to express force at heavy loads. Peak drops ' +
    'volume further and pushes intensity to near-maximal singles and doubles, letting accumulated ' +
    'fatigue dissipate while the strength built underneath it surfaces — the peaking half of the ' +
    'fitness-fatigue model, where preparedness rises as fatigue falls faster than fitness.',
  accumulation:
    'The deload has dissipated accumulated fatigue while the strength built through the block ' +
    'remains. Returning to Build restarts the cycle at a higher baseline: volume at ' +
    'submaximal loads to drive the next round of hypertrophy and work capacity.',
}

// The 1RM trends each transition's rule accepts (prompt.ts: "1RM trending up" into intensification,
// "flat or up" into realisation). The other transitions list no 1RM criterion.
const RM1_OK: Record<string, readonly string[]> = { intensification: ['up'], realisation: ['flat', 'up'] }

function fmtDelta(d: number): string {
  return d >= 0 ? `+${d.toFixed(1)}` : d.toFixed(1)
}

/**
 * Build the explanation shown when a transition is applied automatically. Returns null for a
 * target with no documented mechanism (defensive — every phase in PeriodizationPhase that the
 * engine can transition into is covered above).
 */
export function buildTransitionRationale(
  fromPhase: PeriodizationPhase,
  toPhase: PeriodizationPhase,
  trainingGoal: string,
  evidence: TransitionEvidence,
): string | null {
  const mechanism = MECHANISM[toPhase]
  if (!mechanism) return null

  const maxRpeDelta = MAX_RPE_DELTA[toPhase]
  const floorWeeks = maxRpeDelta == null ? undefined : evidence.floorWeeks ?? (PHASE_FLOOR_WEEKS as Record<string, number>)[fromPhase]
  const floor = floorWeeks != null && maxRpeDelta != null ? { minWeeks: floorWeeks, maxRpeDelta } : undefined
  const zone = intensityZone(trainingGoal, toPhase)
  const prevZone = intensityZone(trainingGoal, fromPhase)

  const weeks = `${evidence.trainingWeeksInPhase} training week${evidence.trainingWeeksInPhase === 1 ? '' : 's'} of ${phaseLongLabel(fromPhase)} for the program`
  const facts: string[] = [
    floor ? `${weeks} (eligibility floor ${floor.minWeeks})` : weeks,
  ]
  if (evidence.rm1Trend) facts.push(`estimated 1RM trending ${evidence.rm1Trend}`)
  if (evidence.rpeDelta != null) {
    facts.push(
      floor
        ? `RPE running ${fmtDelta(evidence.rpeDelta)} vs expected (threshold ≤ +${floor.maxRpeDelta})`
        : `RPE running ${fmtDelta(evidence.rpeDelta)} vs expected`,
    )
  }

  const loadShift =
    `Working load moves from ${prevZone.pctMin}–${prevZone.pctMax}% for ${prevZone.repMin}–${prevZone.repMax} reps ` +
    `to ${zone.pctMin}–${zone.pctMax}% for ${zone.repMin}–${zone.repMax} reps.`

  // #4258: each criterion is tested here against the same thresholds the prompt states, so the lead says
  // what held. A criterion with no reading is not claimed.
  const failed: string[] = []
  const unread: string[] = []
  if (floor && evidence.trainingWeeksInPhase < floor.minWeeks) failed.push('the eligibility floor')
  if (floor && evidence.rpeDelta != null && evidence.rpeDelta > floor.maxRpeDelta) failed.push('the RPE threshold')
  if (floor && evidence.rpeDelta == null) unread.push('the RPE threshold')
  const rm1Ok = RM1_OK[toPhase]
  if (rm1Ok && evidence.rm1Trend == null) unread.push('the 1RM trend')
  else if (rm1Ok && evidence.rm1Trend != null && !rm1Ok.includes(evidence.rm1Trend)) failed.push('the 1RM trend')
  const missed = [
    ...(failed.length ? [`${failed.join(' and ')} did not hold`] : []),
    ...(unread.length ? [`${unread.join(' and ')} had no reading`] : []),
  ]
  // Into accumulation the rule also asks for low soreness, and into the deload there is no criterion
  // tested here, so neither claims "every criterion" nor a minimum of weeks it did not test.
  const untested = toPhase === 'accumulation' || toPhase === 'deload'
  const lead = evidence.windowEnded
    ? "the phase's window ended"
    : missed.length > 0
      ? `not every criterion held: ${missed.join('; ')}`
      : untested
        ? 'the phase moved on'
        : 'you met every criterion for this transition'
  return `Applied automatically — ${lead}: ${facts.join(', ')}. ${mechanism} ${loadShift}`
}
