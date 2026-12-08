import assert from 'node:assert/strict';
import test from 'node:test';
import { formatLastSets } from '../src/features/workouts/logging/targets.ts';

const lift = { exerciseType: 'weighted' as const, weightUnit: 'kg' as const };

test('equal loads print the unit once', () => {
  assert.equal(formatLastSets(lift, [68, 68, 68], [8, 8, 7]), '68 kg × 8, 8, 7');
});

test('different loads keep a load on every set', () => {
  assert.equal(formatLastSets(lift, [68, 70], [8, 6]), '68 kg × 8 reps, 70 kg × 6 reps');
});

test('unloaded bodyweight sets read as reps, and a +load keeps its sign', () => {
  const bw = { exerciseType: 'bodyweight' as const, weightUnit: 'kg' as const };
  assert.equal(formatLastSets(bw, [0, 0], [10, 9]), '10, 9 reps');
  assert.equal(formatLastSets(bw, [5, 5], [10, 9]), '+5 kg × 10, 9');
});

test('no sets reads as empty', () => {
  assert.equal(formatLastSets(lift, [], []), '');
});
