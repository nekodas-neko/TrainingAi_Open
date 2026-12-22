import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { setsRemain } from '../src/features/workouts/logging/logger-copy.ts';

// #4361 item 9: "Finish early" is quiet while sets remain, and keeps the primary look once none do.

const exercise = (over: object, sets: (string | null)[]) =>
  ({ skipped: false, retired: false, sets: sets.map((completedAt) => ({ completedAt })), ...over }) as never;

test('sets remain while any live exercise has an undone set', () => {
  assert.equal(setsRemain({ exercises: [exercise({}, ['t', null])] }), true);
  assert.equal(setsRemain({ exercises: [exercise({}, ['t', 't'])] }), false);
});

test('a skipped or retired exercise does not count as remaining', () => {
  assert.equal(setsRemain({ exercises: [exercise({}, ['t']), exercise({ skipped: true }, [null])] }), false);
  assert.equal(setsRemain({ exercises: [exercise({ retired: true }, [null])] }), false);
});

test('the button takes the surface variant only while sets remain', () => {
  const src = readFileSync(new URL('../src/features/workouts/screens/GuidedWorkoutScreen.tsx', import.meta.url), 'utf8');
  assert.match(src, /title="Finish early"\s+variant=\{setsRemain\(workout\) \? 'surface' : 'primary'\}/);
});
