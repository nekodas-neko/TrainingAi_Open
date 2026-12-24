import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import { CoachActions } from '../src/features/coach/data/CoachActions.ts';
import { offersNoApply } from '../src/features/coach/data/changeOutcome.ts';
import { coachError } from '../src/features/coach/data/models.ts';
import { CoachPatchSchema } from '../src/features/coach/data/patch.ts';

// #5149: a target that is not there at all answers 404. Made-up values; the transport is a stub.
const patch = CoachPatchSchema.parse({
  domain: 'injury',
  targetId: '11111111-1111-4111-8111-111111111111',
  changes: [{ id: 'r', field: 'resolved', from: false, to: true }],
});
const answering = (status: number) =>
  new CoachActions(
    { connection: { post: async () => { throw new ApiError(status); } } } as never,
    () => {},
  );

test('a preview answered "not found" offers no Apply, in the words an apply uses', async () => {
  const preview = await answering(404).preview(patch);
  assert.equal(offersNoApply(preview), true);
  assert.equal(preview.refusal, coachError(new ApiError(404)));
  assert.deepEqual(preview.consequences, [{ kind: 'warn', text: preview.refusal }]);
});

test('any other failed preview is still a failure to retry', async () => {
  await assert.rejects(answering(500).preview(patch), ApiError);
});
