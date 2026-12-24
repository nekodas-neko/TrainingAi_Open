// #5083: a lift with no library id is matched by name whichever side it is on. Made-up figures.
import assert from 'node:assert/strict';
import test from 'node:test';
import { compareLifts } from '../src/features/trials/data/compare-lifts.ts';

const at = '2026-12-10T12:00:00.000Z';
const lift = (exerciseId: string | null, estimated1rm: number) => ({ exerciseId, exerciseName: 'Back Squat', estimated1rm, achievedAt: at });
const row = (mineKg: number | null, kg: number) => ({ exercise: 'Back Squat', exerciseType: null, mineKg, friends: [{ name: 'Sam Test', kg }] });

test('your record with no library id is found beside a friend’s that has one', () => {
  const [first] = compareLifts([row(null, 112)], [lift(null, 120)], [lift('library-squat', 112)], 'UTC', []);
  assert.equal(first.mineKg, 120);
  assert.equal(first.mineDay, '2026-12-10');
  assert.equal(first.theirKg, 112);
});

test('a record that carries another library id is not taken by its name', () => {
  const [first] = compareLifts([row(null, 112)], [lift('another-squat', 200)], [lift('library-squat', 112)], 'UTC', []);
  assert.equal(first.mineKg, null);
});
