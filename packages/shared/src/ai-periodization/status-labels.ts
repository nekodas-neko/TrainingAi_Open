/**
 * The words the AI Periodization status rows use, shared by the web card and the
 * native app so a phase and a "last trained" label read the same on both (#2900).
 */

import type { PeriodizationPhase } from '../types/ai-periodization'

export const PHASE_LABELS: Record<PeriodizationPhase, string> = {
  baseline: 'Baseline',
  accumulation: 'Build',
  intensification: 'Intensify',
  realisation: 'Peak',
  deload: 'Deload',
}

/** The long form of the same names (#4436). The plain words are already short, so the two maps
 *  agree; the ids they are keyed by are the stored values and do not change (#4227). */
export const PHASE_LONG_LABELS: Record<PeriodizationPhase, string> = {
  baseline: 'Baseline',
  accumulation: 'Build',
  intensification: 'Intensify',
  realisation: 'Peak',
  deload: 'Deload',
}

/** A phase's label; a value the type does not know (an older stored row) reads as itself. */
export function phaseLabel(phase: string): string {
  return (PHASE_LABELS as Record<string, string>)[phase] ?? phase
}

/** A phase written out in full; a value the type does not know reads as itself. */
export function phaseLongLabel(phase: string): string {
  return (PHASE_LONG_LABELS as Record<string, string>)[phase] ?? phase
}

/** The names the standard phase sets are seeded with. */
const DEFAULT_PHASE_NAMES: Record<string, string> = {
  Accumulation: 'accumulation',
  Intensification: 'intensification',
  Realisation: 'realisation',
}

/** A stored phase's name as it is shown (#4227): a default name reads as its plain word, and a name a person
 *  typed is left alone. Nothing stored changes. */
export function storedPhaseName(name: string): string {
  return Object.hasOwn(DEFAULT_PHASE_NAMES, name) ? phaseLongLabel(DEFAULT_PHASE_NAMES[name]!) : name
}

/** #5196: said instead of a phase name and cycle once an automatic program's last phase is finished. */
export const BETWEEN_BLOCKS_LABEL = 'Between blocks'

/** The name shown for where a program stands: the phase's, or that it is between blocks. */
export function shownPhaseName(status: { blockComplete?: boolean; phase: { name: string } }): string {
  return status.blockComplete ? BETWEEN_BLOCKS_LABEL : storedPhaseName(status.phase.name)
}

/** The right-hand recency label of a session row: "Never trained", "Trained today", "Yesterday",
 *  "3d ago". Never "1 days ago". */
export function lastTrainedLabel(daysAgo: number | null | undefined): string {
  if (daysAgo == null) return 'Never trained'
  if (daysAgo <= 0) return 'Trained today'
  if (daysAgo === 1) return 'Yesterday'
  return `${daysAgo}d ago`
}
