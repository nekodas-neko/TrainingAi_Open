import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lbsToKg } from '@trainingai/shared/workout/units';
import { MAX_ENTERED } from '../src/features/trials/data/plates-trial.ts';
import { platesCaption } from '../src/features/workouts/logging/plates.ts';

// #4932 item 10: no plate line above the Plate loader's own limit, in the unit the lift is logged in.
test('the limit is 1000 in the display unit: a line at 1000, none at 1001', () => {
  assert.equal(MAX_ENTERED, 1000);
  assert.ok(platesCaption(1000, 'kg'), 'at the limit there is still a line');
  assert.equal(platesCaption(1001, 'kg'), null);
  assert.ok(platesCaption(lbsToKg(1000), 'lb'), 'the limit is in pounds for a pound lift');
  assert.equal(platesCaption(lbsToKg(1001), 'lb'), null);
});
