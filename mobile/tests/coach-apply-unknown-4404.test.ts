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
        return (previews.shift() ?? (() => ({ consequences: [], drift: [], target })))();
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
const target = { id: null, label: 'your goals' };
const preview = (rows: unknown[]) => () => ({ consequences: [], drift: rows, target });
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

// Round 1, item 1: a row has three answers (holds, does not hold, cannot tell).
const injury = CoachPatchSchema.parse({
  domain: 'injury',
  targetId: null,
  changes: [
    { id: 'area', field: 'muscleName', from: null, to: 'Shoulder' },
    { id: 'sev', field: 'severity', from: null, to: 'mild' },
  ],
});
const maybeApplied = (e: unknown) => (e as CoachApplyOutcomeError).outcome === 'undetermined';
test('an injury create that landed is not reported as part-applied: the area cannot be told, so the answer is "not known"', async () => {
  const s = setup({
    apply: timeout,
    previews: [preview([{ changeId: 'sev', field: 'severity', expected: '—', actual: 'mild' }])],
  });
  await assert.rejects(() => s.actions.apply(injury, ['area', 'sev']), maybeApplied);
  const text = coachError(new CoachApplyOutcomeError('undetermined', 'x'));
  assert.equal(text, 'x');
  assert.equal(applies(s.calls), 1);
});
test('the not-known sentence never says "not applied" or "not changed"', async () => {
  const s = setup({ apply: timeout, previews: [preview([])] });
  await assert.rejects(
    () => s.actions.apply(injury, ['area', 'sev']),
    (error) => {
      assert.ok(maybeApplied(error));
      const text = (error as Error).message;
      assert.match(text, /may have been applied/);
      assert.match(text, /goals, program or injury list/);
      assert.doesNotMatch(text, /not applied|not changed|did not/i);
      return true;
    },
  );
});
test('a resolve gives no drift at all, so it cannot be told either', async () => {
  const resolve = CoachPatchSchema.parse({
    domain: 'injury',
    targetId: null,
    changes: [
      { id: 'area', field: 'muscleName', from: 'Shoulder', to: 'Shoulder' },
      { id: 'res', field: 'resolved', from: false, to: true },
    ],
  });
  const s = setup({ apply: timeout, previews: [preview([])] });
  await assert.rejects(() => s.actions.apply(resolve, ['area', 'res']), maybeApplied);
});
test('a session-exercise removal cannot be told from the preview', async () => {
  const removal = CoachPatchSchema.parse({
    domain: 'session_exercise',
    targetId: '3f1b8c52-7a9e-4d44-9b0a-1c2d3e4f5a6b',
    changes: [{ id: 'rm', field: 'removed', from: false, to: true }],
  });
  const s = setup({ apply: timeout, previews: [preview([])] });
  await assert.rejects(() => s.actions.apply(removal, ['rm']), maybeApplied);
});
test('a goal set to nothing that landed holds: the preview prints "—" for nothing', async () => {
  const clear = CoachPatchSchema.parse({
    domain: 'user_goals',
    targetId: null,
    changes: [{ id: 'cal', field: 'calorieGoal', from: 2400, to: null }],
  });
  const s = setup({
    apply: timeout,
    previews: [preview([{ changeId: 'cal', field: 'calorieGoal', expected: '2400', actual: '—' }])],
  });
  assert.equal((await s.actions.apply(clear, ['cal']))?.summary, APPLIED_BY_CHECK);
});
test('a whole-number goal compares as the rounded value, not as text', async () => {
  const s = setup({
    apply: timeout,
    previews: [preview([{ ...STEPS_LANDED, actual: '9000.0' }])],
  });
  assert.equal((await s.actions.apply(patch, ['steps']))?.summary, APPLIED_BY_CHECK);
});
test('a check that finds the stored value unchanged is still "not applied" for a compared field', async () => {
  const s = setup({ apply: timeout, previews: [preview([])] });
  await assert.rejects(() => s.actions.check(patch, ['steps']), (e) => (e as CoachApplyOutcomeError).outcome === 'not_applied');
});
test('an applied-by-check summary says there is no Undo', () => {
  assert.match(APPLIED_BY_CHECK, /no Undo/);
});

// #4404 item 3. The card measures the rows left on; the preview route and its request shape are unchanged.
import { acceptedPatch } from '../src/features/coach/data/CoachActions.ts';
test('the consequences are measured for the accepted rows only', async () => {
  const bodies: unknown[] = [];
  const resources = {
    connection: {
      post: async (_path: string, body: unknown) => {
        bodies.push(body);
        return { consequences: [], drift: [], target };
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

// #4414: the preview now answers for an injury's area and recovered flag and for a removal. Made-up values.
const lostInjury = CoachPatchSchema.parse({
  domain: 'injury',
  targetId: null,
  changes: [
    { id: 'area', field: 'muscleName', from: null, to: 'Wrist' },
    { id: 'sev', field: 'severity', from: null, to: 'mild' },
  ],
});
const entry = (id: string, field: string, expected: string, actual: string) => ({ changeId: id, field, expected, actual });
const outcomeOf = (e: unknown) => (e as CoachApplyOutcomeError).outcome;
test('#4414 an injury create that landed settles as applied from the area and severity entries', async () => {
  const s = setup({
    apply: timeout,
    previews: [preview([entry('area', 'muscleName', '—', 'Wrist'), entry('sev', 'severity', '—', 'mild')])],
  });
  assert.equal((await s.actions.apply(lostInjury, ['area', 'sev']))?.summary, APPLIED_BY_CHECK);
  assert.equal(applies(s.calls), 1);
});
test('#4414 an area the server reports with another value is not held, so a landed severity reads partial', async () => {
  const s = setup({
    apply: timeout,
    previews: [preview([entry('area', 'muscleName', 'Wrist', 'Ankle'), entry('sev', 'severity', '—', 'mild')])],
  });
  await assert.rejects(() => s.actions.apply(lostInjury, ['area', 'sev']), (e) => outcomeOf(e) === 'partial');
});
const recover = CoachPatchSchema.parse({
  domain: 'injury',
  targetId: '3f1b8c52-7a9e-4d44-9b0a-1c2d3e4f5a6b',
  changes: [{ id: 'res', field: 'resolved', from: false, to: true }],
});
test('#4414 a recovered flag that landed settles as applied', async () => {
  const s = setup({ apply: timeout, previews: [preview([entry('res', 'resolved', 'false', 'true')])] });
  assert.equal((await s.actions.apply(recover, ['res']))?.summary, APPLIED_BY_CHECK);
});
test('#4414 a recovered flag with no entry could be an older server: still "may have been applied", never "not applied"', async () => {
  const s = setup({ apply: timeout, previews: [preview([])] });
  await assert.rejects(() => s.actions.apply(recover, ['res']), maybeApplied);
});
const removal4414 = CoachPatchSchema.parse({
  domain: 'session_exercise',
  targetId: '3f1b8c52-7a9e-4d44-9b0a-1c2d3e4f5a6b',
  changes: [{ id: 'rm', field: 'removed', from: false, to: true }],
});
test('#4414 a landed removal settles as applied', async () => {
  const s = setup({ apply: timeout, previews: [preview([entry('rm', 'removed', 'false', 'true')])] });
  assert.equal((await s.actions.apply(removal4414, ['rm']))?.summary, APPLIED_BY_CHECK);
});
test('#4414 a removal whose tombstone is gone answers 404: the outcome stays unknown, never "not applied"', async () => {
  const s = setup({
    apply: timeout,
    previews: [
      () => {
        throw new ApiError(404);
      },
    ],
  });
  await assert.rejects(() => s.actions.apply(removal4414, ['rm']), (e) => outcomeOf(e) === 'unknown');
});
test('#4414 once the server has answered for one of these fields, a sibling with no entry is not held', async () => {
  const both = CoachPatchSchema.parse({
    domain: 'injury',
    targetId: null,
    changes: [
      { id: 'area', field: 'muscleName', from: null, to: 'Wrist' },
      { id: 'sev', field: 'severity', from: null, to: 'mild' },
      { id: 'note', field: 'notes', from: null, to: 'a note' },
    ],
  });
  const s = setup({
    apply: timeout,
    previews: [preview([entry('area', 'muscleName', '—', 'Wrist'), entry('sev', 'severity', '—', 'mild')])],
  });
  await assert.rejects(
    () => s.actions.apply(both, ['area', 'sev', 'note']),
    (e) => outcomeOf(e) === 'partial' && /Not changed: .*Notes?/i.test((e as Error).message),
  );
});

test('#4414 a recovery named by its area: the area has no entry of its own, so the answer is not certain', async () => {
  // The server's resolve reports `resolved` and never the area. Silence about the area is not "not changed".
  const named = CoachPatchSchema.parse({
    domain: 'injury',
    targetId: '7c2a4d10-5b6e-4f7a-8b9c-0d1e2f3a4b5c',
    changes: [
      { id: 'area', field: 'muscleName', from: null, to: 'Left shoulder' },
      { id: 'done', field: 'resolved', from: false, to: true },
    ],
  });
  const landed = setup({ apply: timeout, previews: [preview([entry('done', 'resolved', 'false', 'true')])] });
  await assert.rejects(() => landed.actions.apply(named, ['area', 'done']), (e) => outcomeOf(e) === 'undetermined');
  // Recovered elsewhere, and only the area row accepted here: never "not applied, tap Apply again".
  const elsewhere = setup({ apply: timeout, previews: [preview([entry('done', 'resolved', 'false', 'true')])] });
  await assert.rejects(() => elsewhere.actions.apply(named, ['area']), (e) => outcomeOf(e) === 'undetermined');
});

const newLift = CoachPatchSchema.parse({
  domain: 'session_exercise',
  targetId: '3f1b8c52-7a9e-4d44-9b0a-1c2d3e4f5a6b',
  changes: [
    { id: 'name', field: 'exerciseName', from: 'Plank', to: 'Sled drag' },
    { id: 'mus', field: 'newExerciseMuscles', from: null, to: 'Quads, Glutes' },
    { id: 'eq', field: 'newExerciseEquipment', from: null, to: 'Sled' },
  ],
});
test('#4414 a landed swap is applied even when the library entry was edited since (muscles and equipment are advisory)', async () => {
  const s = setup({
    apply: timeout,
    previews: [
      preview([
        entry('name', 'exerciseName', 'Plank', 'Sled drag'),
        entry('mus', 'newExerciseMuscles', '—', 'Quads'),
        entry('eq', 'newExerciseEquipment', '—', 'Sled, Rope'),
      ]),
    ],
  });
  assert.equal((await s.actions.apply(newLift, ['name', 'mus', 'eq']))?.summary, APPLIED_BY_CHECK);
});
test('#4414 a swap that did not land reads not applied whatever the advisory rows say', async () => {
  const s = setup({ apply: timeout, previews: [preview([entry('mus', 'newExerciseMuscles', '—', 'Quads')])] });
  await assert.rejects(() => s.actions.apply(newLift, ['name', 'mus', 'eq']), /timed out/);
});
test('#4414 only advisory rows accepted: nothing decides, so "may have been applied"', async () => {
  const s = setup({ apply: timeout, previews: [preview([entry('mus', 'newExerciseMuscles', '—', 'Quads, Glutes')])] });
  await assert.rejects(() => s.actions.apply(newLift, ['mus', 'eq']), maybeApplied);
});
