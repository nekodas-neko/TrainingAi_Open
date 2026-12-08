import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { lastSetsLine, oneRmLine } from '../src/features/workouts/logging/logger-copy.ts';

// #4361 item 1: the set screen's "Last:" line carries the weights, in the same words as the session screen.

const screen = () =>
  readFileSync(new URL('../src/features/workouts/screens/GuidedWorkoutScreen.tsx', import.meta.url), 'utf8');

test('Last: shows the loads, not just the reps', () => {
  assert.equal(
    lastSetsLine({ exerciseType: 'weighted', weightUnit: 'kg', lastWeights: [60, 60, 60], lastReps: [8, 8, 7] }, '7 Dec'),
    'Last: 60 kg × 8, 8, 7 · 7 Dec',
  );
});

test('the one-rep-max line reads as a share of the max with a middle dot', () => {
  assert.equal(oneRmLine('Estimated 1RM: 90 kg', 75.3), 'Estimated 1RM: 90 kg · 75.3% of 1RM');
  assert.equal(oneRmLine('Estimated 1RM: 90 kg', null), 'Estimated 1RM: 90 kg');
});

test('the set screen uses the shared line at caption size', () => {
  const src = screen();
  assert.match(src, /lastSetsLine\(/);
  assert.doesNotMatch(src, /lastReps\.join/);
  assert.doesNotMatch(src, / - Load /);
});
