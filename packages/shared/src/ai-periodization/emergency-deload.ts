import { ACWR_THRESHOLDS } from './acwr'
import type { PrescriptionSignals } from './signals'
import type { SessionPeriodization } from '@trainingai/shared/types/ai-periodization'
import { holdsOneDayDeload } from './one-day-deload'

export type EmergencySignals = Pick<PrescriptionSignals,
  'consecutiveSessionDaysOfThisType' | 'hoursSinceLastSession' | 'soreMusclesInSession' | 'activeInjuredMusclesInSession' | 'acwr' | 'rpeTrend' | 'repCompletionRate' | 'selfReportedSick' | 'deloadEvidence'>
export type EmergencyState = Pick<SessionPeriodization,
  'phase' | 'prescription' | 'prescriptionStatus' | 'prescriptionExpiresAt'>

// Emergency deloads are OFFERED, not imposed, and lighten one session: neither generating nor
// accepting one moves the persisted phase (#3799). While one is pending or accepted — or the
// phase is already a deload — the stateless signal check is suppressed so it can't re-fire on
// every prescribe call.
/** What fired an emergency deload, named once where it is decided so the plan and the sheet can say
 *  it (#2405). The sheet fell back to "sore muscle flagged in your check-in" for every whole-session
 *  deload, so a sick day read as soreness. */
export type EmergencyTriggerKind =
  | 'illness' | 'consecutive-days' | 'soreness' | 'training-load' | 'effort' | 'missed-reps'
export interface EmergencyTrigger {
  kind: EmergencyTriggerKind
  /** Shown on each deloaded exercise (the deload sheet and the card row). Short. */
  note: string
  /** For the prescription's own `reasoning`, mid-sentence. */
  reason: string
}

/**
 * The first emergency condition that holds, or null. Order is the order a lifter would want it
 * named: their own report first, because it is the one thing no biometric here knows, then the
 * numbers. `shouldTriggerEmergencyDeload` asks exactly `!== null` of this (after its state guards),
 * so the answer to "did it fire" and "what fired it" cannot disagree.
 */
export function emergencyDeloadTrigger(signals: EmergencySignals): EmergencyTrigger | null {
  // #5090: after a break, old evidence stops counting and nothing else changes. So effort and missed
  // reps each fire only when they hold on the whole recent history AND on what is left since the break:
  // dropping old easy sets on its own can lift an average over the line.
  const since = signals.deloadEvidence ?? signals
  const muchHarder = (s: Pick<PrescriptionSignals, 'rpeTrend'>) => s.rpeTrend !== null && s.rpeTrend.delta > 2.0
  const missing = (s: Pick<PrescriptionSignals, 'repCompletionRate'>) =>
    s.repCompletionRate !== null && s.repCompletionRate < 0.7
  if (signals.selfReportedSick) {
    return { kind: 'illness', note: 'Deload — you reported feeling unwell', reason: 'you reported feeling unwell in your check-in' }
  }
  if (signals.consecutiveSessionDaysOfThisType >= 4) {
    return { kind: 'consecutive-days', note: 'Deload — four or more days in a row on this session', reason: 'this session has come up four or more days in a row' }
  }
  if (signals.hoursSinceLastSession !== null && signals.hoursSinceLastSession < 36 && signals.soreMusclesInSession.length >= 3) {
    return { kind: 'soreness', note: 'Deload — several muscles are sore after a recent session', reason: 'several muscles are sore and you trained recently' }
  }
  if (signals.acwr !== null && signals.acwr > ACWR_THRESHOLDS.highMax) {
    return { kind: 'training-load', note: 'Deload — your training load is well above your usual', reason: 'your training load is well above your usual' }
  }
  // #4061: Preview's set card has no RPE row, so its new sets are `rpeSource: 'expected'`, which
  // `rpeTrendFromSets` reads as exactly on plan. From that data the delta is 0 and this trigger cannot
  // fire. The others above and below still can. A tapped effort answer does not feed it (#4068).
  if (muchHarder(signals) && muchHarder(since)) {
    return { kind: 'effort', note: 'Deload — sets have been feeling much harder lately', reason: 'your sets have been feeling much harder lately' }
  }
  if (missing(signals) && missing(since)) {
    return { kind: 'missed-reps', note: 'Deload — you have been missing reps', reason: 'you have been missing reps' }
  }
  return null
}

export function shouldTriggerEmergencyDeload(signals: EmergencySignals, state: EmergencyState, now = new Date()): boolean {
  if (state.phase === 'deload') return false
  if (holdsOneDayDeload(state, now)) return false
  // Active injuries are NOT a standalone trigger here (AI-4) — the prompt already
  // receives activeInjuredMusclesInSession separately and documents the finer-grained
  // session_swap_recommended path (lib/ai-periodization/prompt.ts), so the LLM can weigh
  // an injury's actual severity/muscle instead of every injury forcing the blunt
  // 2-set/50% emergency branch regardless of how minor it is.
  // Self-reported illness is a standalone trigger (owner call 2026-07-29). Training through a fever
  // is the one case where the lifter knows something no biometric here does yet, so their own
  // report counts — the recommendation is still only OFFERED, never imposed, so this deloads the
  // session they get if they choose to train rather than blocking them.
  return emergencyDeloadTrigger(signals) !== null
}
