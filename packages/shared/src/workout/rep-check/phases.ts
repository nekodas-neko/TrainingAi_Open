// The phases of one rep (plan section 5.5, brief item 4).
//
// An overhead press shape has four: dip, drive, lockout, lowering. Any other lift gets the generic
// pair, up and down. A rep that starts at the top gets the same names in the order they happen:
// down then up, or lowering, dip, drive, lockout. The shape is named by the caller (a movement pattern), never guessed from a lift
// name. Phases are read off the same smoothed driving signal the rep was found on.

import type { DetectedRep } from '@trainingai/shared/workout/rep-check/detect'
import type { SignalSample } from '@trainingai/shared/workout/rep-check/signal'
import type { RepShape } from '@trainingai/shared/workout/rep-check/profile'

export type PressPhaseName = 'dip' | 'drive' | 'lockout' | 'lowering'
export type GenericPhaseName = 'up' | 'down'
export type PhaseName = PressPhaseName | GenericPhaseName

export interface RepPhase {
  name: PhaseName
  fromMs: number
  toMs: number
  durationMs: number
  /** False when the clip does not say: a dip needs the hands to have been seen arriving at the
   *  bottom, and in a clip that starts there the first rep has no such moment. Its length is 0. */
  measured: boolean
}

/** The longest pause at the bottom that still counts as the dip before a drive. A longer one is the
 *  lifter resting between reps: the signal cannot say where the rest ends and the dip begins, so the
 *  dip is left unmeasured rather than stretched over the rest. */
export const DIP_MAX_PAUSE_MS = 600

function phase(name: PhaseName, fromMs: number, toMs: number, measured = true): RepPhase {
  const to = Math.max(fromMs, toMs)
  return { name, fromMs, toMs: to, durationMs: to - fromMs, measured }
}

function crossing(a: SignalSample, b: SignalSample, level: number): number {
  const span = b.value - a.value
  if (span === 0) return b.tMs
  const u = (level - a.value) / span
  return a.tMs + (b.tMs - a.tMs) * Math.min(1, Math.max(0, u))
}

/** When the signal first reaches the top band on the way up, between the start and the peak. */
function reachTop(samples: readonly SignalSample[], rep: DetectedRep, level: number): number {
  for (let i = rep.bottom.sampleIndex + 1; i <= rep.peak.sampleIndex; i++) {
    if (samples[i].tMs >= rep.riseStartMs && samples[i].value >= level) {
      return Math.max(rep.riseStartMs, crossing(samples[i - 1], samples[i], level))
    }
  }
  return rep.peak.tMs
}

/** When the signal first drops out of the top band after the peak. */
function leaveTop(samples: readonly SignalSample[], rep: DetectedRep, level: number): number {
  for (let i = rep.peak.sampleIndex + 1; i <= rep.to.sampleIndex; i++) {
    if (samples[i].value < level) return crossing(samples[i - 1], samples[i], level)
  }
  return rep.endMs
}

export function repPhases(
  rep: DetectedRep,
  samples: readonly SignalSample[],
  bandPx: number,
  shape: RepShape,
): RepPhase[] {
  if (shape === 'up_down') {
    return rep.startsAt === 'bottom'
      ? [phase('up', rep.startMs, rep.peak.tMs), phase('down', rep.peak.tMs, rep.endMs)]
      : [phase('down', rep.startMs, rep.bottom.tMs), phase('up', rep.bottom.tMs, rep.endMs)]
  }

  const dipMeasured = rep.bottomStartMs != null && rep.riseStartMs - rep.bottomStartMs <= DIP_MAX_PAUSE_MS
  const dip = phase('dip', dipMeasured ? (rep.bottomStartMs as number) : rep.riseStartMs, rep.riseStartMs, dipMeasured)
  if (rep.startsAt === 'top') {
    // The hold at the top falls between two reps, where the signal cannot split it from a rest.
    return [
      phase('lowering', rep.startMs, rep.bottomStartMs ?? rep.bottom.tMs),
      dip,
      phase('drive', rep.riseStartMs, rep.endMs),
      phase('lockout', rep.endMs, rep.endMs, false),
    ]
  }

  const topLevel = rep.peak.value - bandPx
  const lockStart = Math.min(reachTop(samples, rep, topLevel), rep.endMs)
  const lockEnd = Math.min(Math.max(leaveTop(samples, rep, topLevel), lockStart), rep.endMs)
  return [
    dip,
    phase('drive', rep.startMs, lockStart),
    phase('lockout', lockStart, lockEnd),
    phase('lowering', lockEnd, rep.endMs),
  ]
}
