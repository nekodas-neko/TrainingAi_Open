import { CoachApplyOutcomeError } from './models.ts';
import type { CoachPatch } from './patch.ts';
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
  // The card's own "Check again" sentence points at a button that is gone once this is recorded.
  return { status: 'stale', detail: outcome === 'unknown' ? UNKNOWN_RECORDED_TEXT : verdict };
}
export const UNKNOWN_RECORDED_TEXT =
  'We could not tell whether this change was applied. Check your goals, program or injury list before doing anything else, or ask Coach for a fresh suggestion.';
/** Partial and maybe-applied end the card at once: Apply is unavailable from there anyway. */
export const recordedAtOnce = (outcome: CardOutcome) =>
  outcome === 'partial' || outcome === 'undetermined';

/** What one tap of Apply sent: the rows and value, kept only while an outcome is open. */
export type Sent = { patch: CoachPatch; ids: string[] };
/**
 * One tap. Captures what is sent, runs the write, and releases the capture unless an outcome is open.
 * A tap that wrote nothing (`null`: another write was in flight) opened no outcome, so the next tap
 * reads the card as it is shown, never the rows or value of the tap that did nothing.
 */
export async function tapApply<R>(
  slot: { current: Sent | null },
  outcome: CardOutcome,
  build: () => Sent,
  run: (sent: Sent) => Promise<R | null>,
): Promise<R | null> {
  if (!slot.current) slot.current = build();
  try {
    const result = await run(slot.current);
    if (!result && outcome === null) slot.current = null;
    return result;
  } catch (cause) {
    if (!cardOutcome(cause)) slot.current = null;
    throw cause;
  }
}
/** Cancel on a card whose outcome is not settled does not claim "cancelled". */
export const cancelResult = (outcome: CardOutcome, verdict: string | null): WidgetResult =>
  uncertainResult(outcome, verdict) ?? { status: 'cancelled' };
/** The Retry preview button shows whenever there is no preview for the rows now switched on. */
export const showRetryPreview = (hasPreviewForRows: boolean, interactive: boolean) =>
  interactive && !hasPreviewForRows;

/**
 * The sentence under an applied card, written here from the change record's own summary so no model
 * request is needed to say it (#4593). It goes into the conversation as the Coach's text, so the next
 * turn reads that the change was made, and later that it was undone.
 */
export const appliedLine = (summary: string) => `Done — ${summary.trim().replace(/[.\s]+$/, '')}.`;
export const undoneLine = (summary: string) => `Undone — ${summary.trim().replace(/[.\s]+$/, '')}.`;

/**
 * A change the server says moves nothing (a plate step already at the cap, #4596) is shown with the
 * reason and one OK; Apply is not on the card, so it cannot write a record of a change that did nothing.
 */
export const offersNoApply = (preview: { refusal?: string } | null) => !!preview?.refusal;

/** Whether the "Review change" screen's Hold to apply may write: a measured preview, in date and not refused (#5149). */
export const canHoldApply = (
  preview: { refusal?: string; drift: readonly unknown[] } | null,
  outcome: CardOutcome,
) => !!preview && !preview.drift.length && !offersNoApply(preview) && !applyUnavailable(outcome);

/** How many cards of one reply have been applied. */
export const appliedIn = (parts: readonly { output?: unknown }[]) =>
  parts.filter((p) => (p.output as { status?: unknown } | undefined)?.status === 'applied').length;
/**
 * What a card's measurement is for: the rows left switched on, and the changes applied beside it. A second
 * card waiting in the same reply is measured again once the first is applied, so it cannot keep saying
 * what was true before (#4452: "new injury" for an area that now has one).
 */
export const measureKey = (rows: string, appliedBefore: number) => `${appliedBefore}:${rows}`;
