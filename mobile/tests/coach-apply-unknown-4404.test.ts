import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/features/account/api/client.ts';
import { CoachActions, APPLIED_BY_CHECK } from '../src/features/coach/data/CoachActions.ts';
import { CoachApplyOutcomeError, coachError } from '../src/features/coach/data/models.ts';
import { CoachPatchSchema } from '../src/features/coach/data/patch.ts';

// #4404 item 2. Made-up values; the transport is a stub and no model is called.
const patch = CoachPatchSchema.parse({
  domain: 'user_goals',
  targetId: null,
  changes: [
    { id: 'steps', field: 'stepsGoal', from: 8000, to: 9000 },
    { id: 'water', field: 'waterGoalMl', from: 2000, to: 2250 },
  ],
});
const drift = (id: string, field: string, expected: number, actual: number) => ({
  changeId: id,
  field,
  expected: String(expected),
  actual: String(actual),
});
const STEPS_LANDED = drift('steps', 'stepsGoal', 8000, 9000);
const WATER_LANDED = drift('water', 'waterGoalMl', 2000, 2250);

function setup(opts: {
  apply: () => unknown;
  previews: (() => unknown)[];
}) {
  const calls: string[] = [];
  const invalidated: string[][] = [];
  let refreshed = 0,
    changed = 0;
  const previews = [...opts.previews];
  const resources = {
    connection: {
      post: async (path: string) => {
        calls.push(path);
        if (path === '/api/coach/apply') return opts.apply();
        return (previews.shift() ?? (() => ({ consequences: [], drift: [], target: null })))();
      },
    },
    changes: { pendingFor: () => [] },
    invalidate: (paths: string[]) => invalidated.push(paths),
    refreshVisible: async () => {
      refreshed++;
    },
  };
  const actions = new CoachActions(resources as never, () => changed++);
  return { actions, calls, invalidated, counts: () => ({ refreshed, changed }) };
}
const preview = (rows: unknown[]) => () => ({ consequences: [], drift: rows, target: null });
const timeout = () => {
  throw new Error('network request timed out');
};
const applies = (calls: string[]) => calls.filter((c) => c === '/api/coach/apply').length;

test('a timed-out apply whose accepted values already hold resolves as applied and refreshes the caches', async () => {
  const s = setup({ apply: timeout, previews: [preview([STEPS_LANDED, WATER_LANDED])] });
  const result = await s.actions.apply(patch, ['steps', 'water']);
  assert.equal(result?.summary, APPLIED_BY_CHECK);
  assert.equal(applies(s.calls), 1);
  assert.ok(s.invalidated.length >= 1);
  assert.equal(s.counts().changed, 1);
});
test('a 5xx is checked the same way', async () => {
  const s = setup({
    apply: () => {
      throw new ApiError(504);
    },
    previews: [preview([STEPS_LANDED, WATER_LANDED])],
  });
  assert.equal((await s.actions.apply(patch, ['steps', 'water']))?.summary, APPLIED_BY_CHECK);
});
test('values that do not hold keep the apply error, and the caches are still refreshed', async () => {
  const s = setup({ apply: timeout, previews: [preview([])] });
  await assert.rejects(() => s.actions.apply(patch, ['steps', 'water']), /timed out/);
  assert.ok(s.invalidated.length >= 1);
  assert.equal(s.counts().changed, 0);
  assert.equal(applies(s.calls), 1);
});
test('only the accepted rows have to hold', async () => {
  const s = setup({ apply: timeout, previews: [preview([STEPS_LANDED])] });
  assert.equal((await s.actions.apply(patch, ['steps']))?.summary, APPLIED_BY_CHECK);
});
test('some rows holding and some not is reported as partial, naming both', async () => {
  const s = setup({ apply: timeout, previews: [preview([STEPS_LANDED])] });
  await assert.rejects(
    () => s.actions.apply(patch, ['steps', 'water']),
    (error) => {
      assert.ok(error instanceof CoachApplyOutcomeError);
      assert.equal(error.outcome, 'partial');
      const text = coachError(error);
      assert.match(text, /Only part of this change went through/);
      assert.match(text, /Changed: .*Steps/i);
      assert.match(text, /Not changed: .*Water/i);
      return true;
    },
  );
  assert.equal(s.counts().changed, 1);
});
test('a failed check says the outcome is not known, and checking again never sends the write', async () => {
  const s = setup({
    apply: timeout,
    previews: [
      () => {
        throw new ApiError(500);
      },
      preview([STEPS_LANDED, WATER_LANDED]),
    ],
  });
  await assert.rejects(
    () => s.actions.apply(patch, ['steps', 'water']),
    (error) => {
      assert.ok(error instanceof CoachApplyOutcomeError);
      assert.equal(error.outcome, 'unknown');
      assert.match(coachError(error), /could not tell whether this change was applied/);
      return true;
    },
  );
  const result = await s.actions.check(patch, ['steps', 'water']);
  assert.equal(result?.summary, APPLIED_BY_CHECK);
  assert.equal(applies(s.calls), 1);
});
test('a check that finds nothing written says so and does not write', async () => {
  const s = setup({ apply: timeout, previews: [preview([])] });
  await assert.rejects(
    () => s.actions.check(patch, ['steps', 'water']),
    (error) => (error as CoachApplyOutcomeError).outcome === 'not_applied',
  );
  assert.equal(applies(s.calls), 0);
});
test('a refused apply (409, 400, 429) is not checked: nothing was written', async () => {
  for (const status of [409, 400, 429]) {
    const s = setup({
      apply: () => {
        throw new ApiError(status);
      },
      previews: [],
    });
    await assert.rejects(() => s.actions.apply(patch, ['steps', 'water']));
    assert.deepEqual(s.calls, ['/api/coach/apply']);
  }
});

// #4404 item 3. The card measures the rows left on; the preview route and its request shape are unchanged.
import { acceptedPatch } from '../src/features/coach/data/CoachActions.ts';
test('the consequences are measured for the accepted rows only', async () => {
  const bodies: unknown[] = [];
  const resources = {
    connection: {
      post: async (_path: string, body: unknown) => {
        bodies.push(body);
        return { consequences: [], drift: [], target: null };
      },
    },
    changes: { pendingFor: () => [] },
  };
  const actions = new CoachActions(resources as never, () => {});
  await actions.preview(patch);
  await actions.preview(acceptedPatch(patch, ['steps']));
  const sent = (n: number) => (bodies[n] as { changes: { id: string }[] }).changes.map((c) => c.id);
  assert.deepEqual(sent(0), ['steps', 'water']);
  assert.deepEqual(sent(1), ['steps']);
  assert.equal((bodies[1] as { domain: string }).domain, 'user_goals');
  assert.deepEqual(acceptedPatch(patch, ['steps', 'water']), patch);
});
