import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { dialProblem } from '../src/features/coach/data/dial.ts';
import { coachError, CoachApplyOutcomeError } from '../src/features/coach/data/models.ts';
import { CoachPatchSchema } from '../src/features/coach/data/patch.ts';

// #4405 item 2. Pure checks; no network and no model.
test('a decimal on a whole-number dial has a reason', () => {
  for (const field of ['calories', 'stepsGoal', 'waterGoalMl', 'calorieGoal'])
    assert.match(dialProblem(field, 1500.5) ?? '', /whole number/);
});
test('a value outside the server bound has a reason, read from the shared table', () => {
  assert.match(dialProblem('calories', 99999) ?? '', /0 to 20,000 kcal/);
  assert.match(dialProblem('stepsGoal', 200001) ?? '', /0 to 200,000 steps/);
  assert.match(dialProblem('waterGoalMl', -1) ?? '', /0 to 20,000 ml/);
});
test('an empty or half-typed box has a reason, and in-range whole numbers have none', () => {
  assert.match(dialProblem('calories', NaN) ?? '', /Enter a whole number/);
  assert.equal(dialProblem('calories', 2400), null);
  assert.equal(dialProblem('stepsGoal', 200000), null);
  assert.equal(dialProblem('proteinG', 150.5), null, 'a macro may hold a decimal in the schema');
});
test('what the dial refuses is what the patch schema refuses', () => {
  const patch = (field: string, to: number) => ({
    domain: field === 'stepsGoal' ? 'user_goals' : 'nutrition_targets',
    targetId: null,
    changes: [{ id: 'a', field, from: 1000, to }],
  });
  for (const [field, to] of [['calories', 2400.5], ['calories', 99999], ['stepsGoal', 8000.5]] as const) {
    assert.ok(dialProblem(field, to));
    assert.equal(CoachPatchSchema.safeParse(patch(field, to)).success, false);
  }
});
test('a validation error never reads as a connection problem', () => {
  const failure = z.number().int().safeParse(1.5).error;
  assert.ok(failure);
  assert.doesNotMatch(coachError(failure, 'apply this change'), /connection/i);
  assert.match(coachError(new Error('network request timed out'), 'apply'), /connection/i);
  assert.equal(coachError(new CoachApplyOutcomeError('unknown', 'Own text')), 'Own text');
});
test('a box the app cannot read says how to type a number, and an in-range value does not', () => {
  // "1,500" is refused by the parser as ambiguous, so the dial sees NaN.
  assert.match(dialProblem('stepsGoal', NaN) ?? '', /steps\. Type the number without commas or spaces\./);
  assert.doesNotMatch(dialProblem('calories', 99999) ?? '', /commas/);
});
