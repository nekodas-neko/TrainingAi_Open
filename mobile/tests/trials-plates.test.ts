import assert from 'node:assert/strict';
import test from 'node:test';
import { calc1RM } from '@trainingai/shared/1rm';
import { plateBreakdown } from '@trainingai/shared/workout/plate-loading';
import { parseEntered, percentTable, plateLoad, platesLine, weightedRecords } from '../src/features/trials/data/plates-trial.ts';

test('a typed weight must be a positive number up to 1000', () => {
  assert.equal(parseEntered('102,5'), 102.5);
  assert.equal(parseEntered(' 100 '), 100);
  for (const bad of ['', 'abc', '0', '-5', '1001', '1,000', '0x10', '1e2', '1.2.3', '10 5', '1,000.5']) assert.equal(parseEntered(bad), null, bad);
});

test('kilograms: plates per side on a 20 kg bar, a plate used as often as needed', () => {
  const load = plateLoad(100, 'kg', 20);
  assert.deepEqual(load?.perSide, [{ plate: 25, count: 1 }, { plate: 15, count: 1 }]);
  assert.equal(load?.exact, true);
  const heavy = plateLoad(220, 'kg', 20);
  assert.deepEqual(heavy?.perSide, [{ plate: 25, count: 4 }]);
  assert.equal(platesLine(heavy!, 'kg'), '4 × 25 kg');
  assert.equal(plateLoad(20, 'kg', 20)?.perSide.length, 0, 'the bar alone');
  assert.equal(plateLoad(15, 'kg', 20), null, 'below the bar');
});

test('pounds: the common set on a 45 lb bar', () => {
  const load = plateLoad(225, 'lb', 45);
  assert.deepEqual(load?.perSide, [{ plate: 45, count: 2 }]);
  assert.equal(platesLine(load!, 'lb'), '2 × 45 lb');
  const odd = plateLoad(137, 'lb', 45);
  assert.equal(odd?.exact, false);
  assert.equal(odd?.achieved, 135, 'the closest load without going over');
  assert.equal(platesLine(plateLoad(185, 'lb', 45)!, 'lb'), '45 lb + 25 lb');
});

test('the loader is the app’s own plate function, and its old callers are unchanged', () => {
  // The set card's call: one of each plate, kilograms. The new parameters change nothing for it.
  assert.deepEqual(plateBreakdown(100)?.perSide, [25, 15]);
  assert.deepEqual(plateBreakdown(200)?.perSide, [25, 20, 15, 10, 5, 2.5, 1.25], 'one of each, as before');
});

test('the percent table is the inverse of the app’s rep factor, so it agrees with calc1RM', () => {
  const { rows } = percentTable(100, 'kg');
  assert.deepEqual(rows.map((row) => row.reps), [3, 4, 5, 6, 7, 8, 9, 10]);
  for (const row of rows) {
    // Lifting the table's own load for its reps estimates back to about the one-rep max (rounded up to 2.5).
    assert.ok(Math.abs(calc1RM(row.weight, row.reps) - 100) <= 4, `${row.reps} reps`);
  }
  assert.ok(rows[0].percent > rows[7].percent, 'fewer reps, a higher percent');
  assert.equal(rows[0].weight % 2.5, 0);
});

test('pound rows round up to 5 lb, the smallest step a pair of plates makes, and nothing is clamped', () => {
  const { rows } = percentTable(300, 'lb');
  for (const row of rows) assert.equal(row.weight % 5, 0, `${row.reps} reps`);
  const kg = percentTable(300, 'kg').rows;
  assert.ok(kg[0].weight > 250, 'a 300 kg one-rep max shows its real rows, not 250');
  assert.ok(percentTable(600, 'lb').rows[0].weight > 250 * 2.2046, 'pounds are not capped either');
  for (const row of kg) assert.equal(row.weight % 2.5, 0);
  // A row the table prints can be built by the loader.
  for (const row of rows) assert.equal(plateLoad(row.weight, 'lb', 45)?.exact ?? true, true, `${row.weight} lb`);
});

test('only weighted lifts are offered as a one-rep max; a bodyweight index is not kilograms', () => {
  const records = [
    { exerciseName: 'Pull-up', estimated1rm: 135 },
    { exerciseName: 'Bench Press', estimated1rm: 96 },
    { exerciseName: 'Squat', estimated1rm: 140 },
    { exerciseName: 'Mystery', estimated1rm: 500 },
  ];
  const library = [
    { name: 'Pull-up', exerciseType: 'bodyweight' },
    { name: 'Bench Press', exerciseType: 'weighted' },
    { name: 'Squat', exerciseType: 'weighted' },
  ];
  assert.deepEqual(weightedRecords(records, library, 4).map((r) => r.exerciseName), ['Squat', 'Bench Press']);
  assert.deepEqual(weightedRecords(records, [], 4), [], 'with the library not read, nothing is guessed');
  assert.equal(weightedRecords(records, library, 1).length, 1);
});

test('typed weights read the way the rest of the app reads them', () => {
  assert.equal(parseEntered('.5'), 0.5);
  assert.equal(parseEntered('102,5'), 102.5);
  assert.equal(parseEntered('62.125'), 62.125);
  assert.equal(parseEntered('-5'), null);
});

test('the plate loader opens on the unit most of the top lifts are logged in (#4713)', async () => {
  const { defaultPlateUnit } = await import('../src/features/trials/data/plates-trial.ts');
  const lifts = [{ exerciseName: 'A' }, { exerciseName: 'B' }, { exerciseName: 'C' }];
  const units: Record<string, 'kg' | 'lb'> = { A: 'lb', B: 'lb', C: 'kg' };
  assert.equal(defaultPlateUnit(lifts, (name) => units[name]), 'lb');
  assert.equal(defaultPlateUnit(lifts, () => 'kg'), 'kg');
  assert.equal(defaultPlateUnit(lifts.slice(0, 2), (name) => (name === 'A' ? 'lb' : 'kg')), 'kg', 'a tie is kilograms');
  assert.equal(defaultPlateUnit([], () => 'lb'), 'kg', 'no lifts yet is kilograms');
});

test('a record matches the library by exercise id: a same-named bodyweight entry is not weighted, and a renamed lift keeps its record', () => {
  const library = [
    { id: 'lib-a', name: 'Press', exerciseType: 'bodyweight' },
    { id: 'lib-b', name: 'Press', exerciseType: 'weighted' },
    { id: 'lib-c', name: 'Front Squat', exerciseType: 'weighted' },
  ];
  const records = [
    { exerciseId: 'lib-a', exerciseName: 'Press', estimated1rm: 110 },
    { exerciseId: 'lib-b', exerciseName: 'Press', estimated1rm: 60 },
    // The record still carries the name the exercise had before it was renamed.
    { exerciseId: 'lib-c', exerciseName: 'Old Squat Name', estimated1rm: 90 },
  ];
  assert.deepEqual(weightedRecords(records, library, 4).map((r) => r.exerciseId), ['lib-c', 'lib-b']);
  // An answer without ids still matches by name, as before.
  assert.deepEqual(weightedRecords([{ exerciseName: 'Front Squat', estimated1rm: 90 }], library, 4).length, 1);
});
