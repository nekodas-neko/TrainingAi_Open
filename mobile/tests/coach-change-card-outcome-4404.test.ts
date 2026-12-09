import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyUnavailable,
  cancelResult,
  cardFrozen,
  cardOutcome,
  showRetryPreview,
  uncertainResult,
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
