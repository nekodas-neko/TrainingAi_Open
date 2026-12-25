// #5194: after the active program is deleted the server answers with the oldest remaining one, which is
// not switched on. The workout screen must take it, not refuse it as another account's.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCatalog } from '../src/features/workouts/catalog.ts';
import { workoutFixture } from './workout-fixture.ts';

test('a workout catalogue builds for a program that is not switched on', () => {
  const f = workoutFixture('user-one');
  f.meta.program.isActive = false;
  const built = buildCatalog(f.meta, f.next, f.all, f.reader);
  assert.equal(built.program?.id, f.meta.program.id);
});

test('another account’s program is still refused', () => {
  const f = workoutFixture('user-one');
  f.meta.program.userId = 'someone-else';
  assert.throws(() => buildCatalog(f.meta, f.next, f.all, f.reader), /different account/);
});
