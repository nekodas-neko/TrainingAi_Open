/**
 * #5101: the note under a lift in the plan. The plan writes its note when it is made; when a check-in
 * hold or the person's "lighter" or "heavier next time" has moved the weight since, the note says which.
 * The one place that decides it, for every screen that shows a plan row's note. Words only: nothing here
 * changes a weight. The wording is the owner's (#5103).
 */
import { RECENTLY_TRAINED_NOTE_PREFIX } from './per-exercise-deload'

export const NOTE_HELD = 'Held, last session felt heavy'
export const NOTE_HEAVIER = 'Heavier, as you asked'
export const NOTE_LIGHTER = 'Lighter, as you asked'

export interface PlanNoteSource {
  sessionExerciseId?: string
  pct?: number
  autoregNote?: string
  loadCut?: { from: number; to: number }
  liftPreference?: { loadStep?: 'lighter' | 'heavier'; loadStepMark?: number; loadStepUnseen?: boolean; repRange?: unknown }
}

export interface PlanNoteHold {
  rows?: Record<string, { pct: number; heldPct: number }>
  capped?: Record<string, { heldPct: number }>
}

/** What has moved the row's weight since its note was written, or undefined when nothing has. */
function movedBy(row: PlanNoteSource, hold: PlanNoteHold | undefined): string | undefined {
  const id = row.sessionExerciseId ?? ''
  // A lift capped by a held main lift keeps the note it has.
  if (hold?.capped?.[id]?.heldPct === row.pct) return undefined
  const held = hold?.rows?.[id]
  if (held && row.pct === held.heldPct && held.heldPct < held.pct) return NOTE_HELD
  const step = row.liftPreference?.loadStep
  // #5120: named only while the weight differs for it; a role cap can take the step back.
  const mark = row.liftPreference?.loadStepMark
  const shows = !row.liftPreference?.loadStepUnseen
    && (mark == null || row.pct == null || (step === 'heavier' ? row.pct > mark : row.pct >= mark))
  if (step && shows) return step === 'heavier' ? NOTE_HEAVIER : NOTE_LIGHTER
  // A rep range set after the plan was made moves the load off the one a cut's note was written for.
  if (row.liftPreference?.repRange && row.loadCut && row.pct != null && row.pct !== row.loadCut.to) {
    return row.pct > row.loadCut.to ? NOTE_HEAVIER : NOTE_LIGHTER
  }
  return undefined
}

/**
 * The note to show for `row`. `moved` says the weight is not the one the plan's note describes, so a
 * screen must not restate that note's figures. A "Trained recently" line is about the muscle, not the
 * weight, and stays beside either.
 */
export function planRowNote(row: PlanNoteSource, hold: PlanNoteHold | undefined): { note: string | undefined; moved: boolean } {
  const why = movedBy(row, hold)
  const own = row.autoregNote?.trim() || undefined
  if (!why) return { note: own, moved: false }
  const kept = own?.split(' · ').filter(part => part.startsWith(RECENTLY_TRAINED_NOTE_PREFIX)) ?? []
  return { note: [why, ...kept].join(' · '), moved: true }
}
