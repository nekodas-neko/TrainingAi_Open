import assert from 'node:assert/strict';
import test from 'node:test';
import { failedAfterWrite } from '../src/features/trials/data/trial-state.ts';

test('a later write that saves clears an earlier failure on the same trial', () => {
  // Keystroke 1's write fails, keystroke 2's write (the whole note) saves; they settle in that order.
  let failed = failedAfterWrite(null, 'sleep-debt', false);
  assert.equal(failed, 'sleep-debt');
  failed = failedAfterWrite(failed, 'sleep-debt', true);
  assert.equal(failed, null, 'the card no longer says the note did not save');
});

test("a save on another trial leaves a failure where it is", () => {
  assert.equal(failedAfterWrite('sleep-debt', 'targets-and-streaks', true), 'sleep-debt');
  assert.equal(failedAfterWrite('sleep-debt', 'targets-and-streaks', false), 'targets-and-streaks');
});
