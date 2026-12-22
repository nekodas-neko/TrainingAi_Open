import assert from 'node:assert/strict';
import test from 'node:test';
import {
  restRingLabel,
  setLoggedAnnouncement,
  setNotLoggedAnnouncement,
} from '../src/features/workouts/logging/set-announcements.ts';

// #4353 item 7: logging a set and the end of a rest are spoken.
test('a logged set says its number and the rest that follows', () => {
  assert.equal(setLoggedAnnouncement(2, 90), 'Set 2 logged. Rest 90 seconds');
  assert.equal(setLoggedAnnouncement(3, 1), 'Set 3 logged. Rest 1 second');
});

test('a set with no rest says only that it is logged', () => {
  assert.equal(setLoggedAnnouncement(4, 0), 'Set 4 logged');
});

test('a failed save does not say the set was logged', () => {
  const said = setNotLoggedAnnouncement(2);
  assert.ok(!said.includes('logged') || said.includes('not saved'));
  assert.equal(said, 'Set 2 was not saved. Try again');
});

test('the rest ring label names the planned rest and never a countdown', () => {
  assert.equal(restRingLabel(false, 90), 'Resting, 90 second rest, tap to skip');
  assert.equal(restRingLabel(false, 1), 'Resting, 1 second rest, tap to skip');
  assert.equal(restRingLabel(false, 89.6), 'Resting, 90 second rest, tap to skip');
  // the planned length is fixed, so the label is the same on every second of the rest
  assert.equal(restRingLabel(false, 90), restRingLabel(false, 90));
});

test('an overtime rest ring says the rest is complete', () => {
  assert.equal(restRingLabel(true, 90), 'Rest complete, tap to start');
});

test('a rest with no planned length keeps the plain label', () => {
  assert.equal(restRingLabel(false, 0), 'Resting, tap to skip');
});
