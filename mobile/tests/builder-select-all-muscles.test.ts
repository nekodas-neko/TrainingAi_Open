import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUILDER_MUSCLES,
  allMusclesChosen,
  toggleAllMuscles,
} from '../src/features/programs/builder-model';

test('Select all fills in the muscles still missing, once each', () => {
  assert.deepEqual(toggleAllMuscles([]), BUILDER_MUSCLES);
  assert.deepEqual(toggleAllMuscles(['Core', 'Chest']), BUILDER_MUSCLES);
});

test('with every muscle chosen it clears them, in whatever order they were tapped', () => {
  const tapped = [...BUILDER_MUSCLES].reverse();
  assert.equal(allMusclesChosen(tapped), true);
  assert.deepEqual(toggleAllMuscles(tapped), []);
});

test('one muscle short is not every muscle', () => {
  assert.equal(allMusclesChosen(BUILDER_MUSCLES.slice(1)), false);
});
