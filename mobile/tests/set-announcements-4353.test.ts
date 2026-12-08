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

test('the rest ring label has no changing seconds', () => {
  for (const overtime of [false, true]) assert.ok(!/\d/.test(restRingLabel(overtime)));
  assert.equal(restRingLabel(true), 'Rest complete, tap to start');
});
