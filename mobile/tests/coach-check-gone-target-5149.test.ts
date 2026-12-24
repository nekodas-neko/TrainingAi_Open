import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import { CoachActions } from '../src/features/coach/data/CoachActions.ts';
import { CoachApplyOutcomeError, previewSchema } from '../src/features/coach/data/models.ts';
import { CoachPatchSchema, type CoachPatch } from '../src/features/coach/data/patch.ts';

// #5149: a build from before it checks a lost Apply with a preview it takes as it comes. Made-up values.
class OlderBuild extends CoachActions {
  // `preview` as it is on `main` at 65c0b6edf; `check` and what it calls are unchanged.
  override async preview(patch: CoachPatch) {
    return previewSchema.parse(
      await this.resources.connection.post('/api/coach/preview', CoachPatchSchema.parse(patch)),
    );
  }
}
const patch = CoachPatchSchema.parse({
  domain: 'early_deload',
  targetId: '11111111-1111-4111-8111-111111111111',
  changes: [{ id: 'd', field: 'deloadNow', from: false, to: true }],
});
const outcome = async (post: () => Promise<unknown>) => {
  const build = new OlderBuild(
    { connection: { post }, invalidate: () => {}, refreshVisible: async () => {} } as never,
    () => {},
  );
  try {
    await build.check(patch, ['d']);
  } catch (error) {
    return (error as CoachApplyOutcomeError).outcome;
  }
  return 'applied';
};

test('an older build checking against a gone target says it could not tell only on a 404', async () => {
  assert.equal(await outcome(async () => { throw new ApiError(404); }), 'unknown');
  // A 200 with no drift reads as "not applied", which is why the server answers 404.
  assert.equal(
    await outcome(async () => ({ consequences: [], drift: [], refusal: 'x', target: { id: null, label: '' } })),
    'not_applied',
  );
});
