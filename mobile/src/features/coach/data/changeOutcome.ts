import { CoachApplyOutcomeError } from './models.ts';
import type { WidgetResult } from './widgets.ts';

/**
 * Where a change card stands after an Apply that did not end cleanly (#4404). `unknown`: the check
 * itself failed; `partial`: some rows went through; `undetermined`: the server's preview cannot tell
 * for some row, so the change may have been applied. Null: nothing is written that we know of.
 */
export type CardOutcome = 'unknown' | 'partial' | 'undetermined' | null;

export function cardOutcome(cause: unknown): CardOutcome {
  if (!(cause instanceof CoachApplyOutcomeError)) return null;
  return cause.outcome === 'not_applied' ? null : cause.outcome;
}
/** While the outcome is not settled, the card is the question that was asked: rows and values frozen. */
export const cardFrozen = (outcome: CardOutcome) => outcome !== null;
/** Apply (a write) is unavailable once part of it landed or it may have; only a failed check can be repeated. */
export const applyUnavailable = (outcome: CardOutcome) =>
  outcome === 'partial' || outcome === 'undetermined';

/**
 * What the Coach is told about a card that is closed or settles with a doubt. A partly written change
 * is never recorded as cancelled or applied, and neither is one that may have been written. The
 * existing `stale` result carries the sentence. Null: nothing to record beyond the person's own choice.
 */
export function uncertainResult(outcome: CardOutcome, verdict: string | null): WidgetResult | null {
  if (!outcome || !verdict) return null;
  return { status: 'stale', detail: verdict };
}
/** Cancel on a card whose outcome is not settled does not claim "cancelled". */
export const cancelResult = (outcome: CardOutcome, verdict: string | null): WidgetResult =>
  uncertainResult(outcome, verdict) ?? { status: 'cancelled' };
/** The Retry preview button shows whenever there is no preview for the rows now switched on. */
export const showRetryPreview = (hasPreviewForRows: boolean, interactive: boolean) =>
  interactive && !hasPreviewForRows;
