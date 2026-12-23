import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appliedIn,
  applyUnavailable,
  cancelResult,
  cardFrozen,
  cardOutcome,
  measureKey,
  recordedAtOnce,
  showRetryPreview,
  tapApply,
  uncertainResult,
  type Sent,
} from '../src/features/coach/data/changeOutcome.ts';
import { CoachApplyOutcomeError } from '../src/features/coach/data/models.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import { WidgetResultSchema } from '../src/features/coach/data/widgets.ts';

// #4404 review round 1, items 4 and 5 and the small ones. Pure rules the card and the review screen share.
const err = (o: ConstructorParameters<typeof CoachApplyOutcomeError>[0]) =>
  new CoachApplyOutcomeError(o, 'sentence');

test('outcomes that are not settled freeze the card; a refusal or "not applied" does not', () => {
  assert.equal(cardOutcome(err('unknown')), 'unknown');
  assert.equal(cardOutcome(err('partial')), 'partial');
  assert.equal(cardOutcome(err('undetermined')), 'undetermined');
  assert.equal(cardOutcome(err('not_applied')), null);
  assert.equal(cardOutcome(new ApiError(409)), null);
  for (const o of ['unknown', 'partial', 'undetermined'] as const) assert.equal(cardFrozen(o), true);
  assert.equal(cardFrozen(null), false);
});
test('Apply is unavailable after a partial or a maybe-applied change; a failed check can be repeated', () => {
  assert.equal(applyUnavailable('partial'), true);
  assert.equal(applyUnavailable('undetermined'), true);
  assert.equal(applyUnavailable('unknown'), false);
  assert.equal(applyUnavailable(null), false);
});
test('a partial outcome is recorded as stale with the sentence, never as cancelled or applied', () => {
  const recorded = uncertainResult('partial', 'Only part went through.');
  assert.deepEqual(recorded, { status: 'stale', detail: 'Only part went through.' });
  assert.ok(WidgetResultSchema.safeParse(recorded).success);
  assert.notEqual(recorded?.status, 'cancelled');
  assert.notEqual(recorded?.status, 'applied');
});
test('Cancel on an unsettled card does not say cancelled; on a settled card it does', () => {
  assert.equal(cancelResult('undetermined', 'May have been applied.').status, 'stale');
  assert.equal(cancelResult('unknown', 'Could not tell.').status, 'stale');
  assert.equal(cancelResult(null, null).status, 'cancelled');
});
test('Retry preview shows whenever there is no preview for the rows now on, even if an older one is held', () => {
  assert.equal(showRetryPreview(false, true), true);
  assert.equal(showRetryPreview(true, true), false);
  assert.equal(showRetryPreview(false, false), false);
});

// Review round 2, item 1: a tap that did nothing must not leave its rows or value captured.
const patchOf = (to: number) =>
  ({ domain: 'user_goals', targetId: null, changes: [{ id: 'cal', field: 'calorieGoal', from: 2200, to }] }) as never;
test('a tap that wrote nothing releases the capture, so the next tap sends the card as shown', async () => {
  const slot: { current: Sent | null } = { current: null };
  const sentValues: unknown[] = [];
  let inFlight = true; // an Undo or another card's Apply holds the write lock
  const run = async (s: Sent) => {
    if (inFlight) return null;
    sentValues.push((s.patch.changes[0] as { to: number }).to);
    return { summary: 'ok' };
  };
  assert.equal(await tapApply(slot, null, () => ({ patch: patchOf(2400), ids: ['cal'] }), run), null);
  assert.equal(slot.current, null);
  inFlight = false;
  // The person moved the dial from 2400 to 2300 meanwhile.
  await tapApply(slot, null, () => ({ patch: patchOf(2300), ids: ['cal'] }), run);
  assert.deepEqual(sentValues, [2300]);
});
test('a capture stays while an outcome is open, and goes when the failure was a refusal', async () => {
  const slot: { current: Sent | null } = { current: null };
  const build = () => ({ patch: patchOf(2400), ids: ['cal'] });
  await assert.rejects(() => tapApply(slot, null, build, async () => { throw err('unknown'); }));
  assert.ok(slot.current);
  // "Check again" that did nothing (write lock held) keeps the question that was asked.
  assert.equal(await tapApply(slot, 'unknown', () => ({ patch: patchOf(1), ids: [] }), async () => null), null);
  assert.equal((slot.current!.patch.changes[0] as { to: number }).to, 2400);
  await assert.rejects(() => tapApply(slot, 'unknown', build, async () => { throw new ApiError(409); }));
  assert.equal(slot.current, null);
});
// Review round 2, item 2.
test('a maybe-applied change is recorded at once, like a partial one', () => {
  assert.equal(recordedAtOnce('undetermined'), true);
  assert.equal(recordedAtOnce('partial'), true);
  assert.equal(recordedAtOnce('unknown'), false);
  assert.equal(recordedAtOnce(null), false);
  assert.deepEqual(uncertainResult('undetermined', 'May have been applied.'), {
    status: 'stale',
    detail: 'May have been applied.',
  });
});
test('a "could not tell" card is recorded without pointing at a button that is gone', () => {
  const r = uncertainResult('unknown', 'Check again before applying it.') as { status: string; detail: string };
  assert.equal(r.status, 'stale');
  assert.doesNotMatch(r.detail, /Check again/);
  assert.match(r.detail, /ask Coach for a fresh suggestion/i);
});

// #4452: two cards waiting in one reply. The second is measured again once the first is applied.
test('a card is measured again when a change beside it is applied, and not otherwise', () => {
  const parts = [{ output: { status: 'applied' } }, { output: undefined }, { output: { status: 'cancelled' } }];
  assert.equal(appliedIn(parts), 1);
  assert.equal(appliedIn(parts.slice(1)), 0);
  assert.notEqual(measureKey('c1,c2', 0), measureKey('c1,c2', 1));
  assert.equal(measureKey('c1,c2', 1), measureKey('c1,c2', 1));
});
