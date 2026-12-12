import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hrProfileTail, OBSERVED_MAX_LABEL } from '../src/features/health/data/hr-profile-line.ts';

// #4345 item 6: the profile card's tile and note say what they are, with units.
test('the tile is not labelled as the raw maximum', () => {
  assert.equal(OBSERVED_MAX_LABEL, 'Repeated max');
});
test('the age estimate and resting rate carry bpm', () => {
  assert.equal(hrProfileTail({ workingMax: 180, estimatedMax: 187, restingHr: 52 }), 'Age estimate 187 bpm · resting 52 bpm.');
});
test('an age estimate equal to the working max is not repeated', () => {
  assert.equal(hrProfileTail({ workingMax: 187, estimatedMax: 187, restingHr: 52 }), 'Resting 52 bpm.');
});
test('a missing figure is a dash, not a unit on nothing', () => {
  assert.equal(hrProfileTail({ workingMax: 187, estimatedMax: 187, restingHr: null }), 'Resting —.');
});
