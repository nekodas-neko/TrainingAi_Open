import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prDetail } from '../src/features/health/data/week-view.ts';
import { estimatedOneRmLine } from '../src/features/workouts/logging/preferences.ts';

// #4345 item 8: the Week and Year screens print one lift's estimated 1RM the same way.
test('the week row and the year line print the same figure for the same lift', () => {
  const week = prDetail({ exerciseName: 'Made-up Press', description: 'Made-up Press 98kg est. 1RM', estimated1rm: 98.2 });
  assert.equal(week, estimatedOneRmLine(98.2, 'weighted', 'kg'));
  assert.equal(week, '98.25 kg est. 1RM');
});
test('a pound lift reads in pounds on the week row', () => {
  const week = prDetail({ exerciseName: 'Made-up Press', description: 'Made-up Press 98kg est. 1RM', estimated1rm: 98 }, 'lb');
  assert.match(week, /^\d+(\.\d)? lb est\. 1RM$/);
});
test('a bodyweight record keeps its rep-max words', () => {
  assert.equal(prDetail({ exerciseName: 'Made-up Pull', description: 'Made-up Pull 7 RM', estimated1rm: 60 }), '7 RM');
});
test('no estimate, no line', () => {
  assert.equal(estimatedOneRmLine(null, 'weighted'), null);
  assert.equal(estimatedOneRmLine(0, 'weighted'), null);
});
