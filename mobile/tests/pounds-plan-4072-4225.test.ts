import assert from 'node:assert/strict';
import { test } from 'node:test';
import { barShareOfOneRm } from '@trainingai/shared/1rm';
import { lbsToKg } from '@trainingai/shared/workout/units';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { carryWeightForward } from '../src/features/workouts/logging/carry.ts';
import { loadLabel, storedLoad } from '../src/features/workouts/logging/preferences.ts';
import {
  formatSetLoad,
  initialWeightIn,
  loadBasis,
  plannedKg,
  rampLoadLabel,
  withWeightUnit,
} from '../src/features/workouts/logging/targets.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { type WorkoutExercise } from '../src/features/workouts/logging/workout.ts';
import { exerciseId, loggingFixture, programId } from './logging-fixture.ts';
import { sqliteFixture } from './storage-fixture.ts';

// #4072 part 2: a planned weight for a lift logged in pounds is a real dumbbell.
// #4225: a weight changed on one set carries to the sets after it.
const lb = (value: number) => lbsToKg(value);
const shown = (kg: number, unit: 'kg' | 'lb') => loadLabel(plannedKg(kg, unit), unit);

test('a pound lift rounds up to the next 2.5 lb; a kilogram lift is untouched', () => {
  assert.equal(shown(lb(16.5), 'lb'), '17.5 lb');
  assert.equal(shown(lb(22.5), 'lb'), '22.5 lb');
  assert.equal(shown(lb(22.6), 'lb'), '25 lb');
  assert.equal(plannedKg(11.25, 'kg'), 11.25);
  assert.equal(plannedKg(11.25), 11.25);
});

function lift(over: Partial<WorkoutExercise> = {}, weights = [11.25, 11.25]): WorkoutExercise {
  return {
    id: exerciseId,
    exerciseType: 'weighted',
    equipment: ['dumbbell'],
    estimated1rm: 16,
    target80: null,
    latestWeight: null,
    weightUnit: 'kg',
    sets: weights.map((w, i) => ({
      id: `s${i}`,
      weight: String(w),
      filledWeight: String(w),
      reps: '10',
      startedAt: null,
      completedAt: null,
      restAfterSec: null,
      planned: { number: i, reps: 10, percent: 70, restSeconds: 60 },
      plannedWeight: w,
      rpe: null,
      rpeSource: null,
      suggestionHandled: false,
    })),
    ...over,
  } as unknown as WorkoutExercise;
}

test('the working load card, the set targets and the opening weight agree for a pound lift', () => {
  const exercise = withWeightUnit(lift(), 'lb');
  const set = exercise.sets[0];
  const opening = loadLabel(set.weight, 'lb');
  const target = formatSetLoad(exercise, {
    weight: String(plannedKg(set.plannedWeight!, 'lb')),
    reps: '10',
  });
  assert.equal(opening, '25 lb');
  assert.equal(target, '25 lb × 10 reps');
  assert.equal(
    initialWeightIn(exercise, set.planned, 'lb'),
    Number(set.weight),
  );
  // 11.25 kg is 24.8 lb; the plan stays in kilograms, only the reading moves.
  assert.equal(set.plannedWeight, 11.25);
});

test('a kilogram lift fills in exactly as before', () => {
  const exercise = withWeightUnit(lift(), 'kg');
  assert.deepEqual(exercise.sets.map((s) => s.weight), ['11.25', '11.25']);
});

test('the % of 1RM next to a rounded pound weight is worked from the rounded weight', () => {
  const rounded = plannedKg(11.25, 'lb');
  assert.equal(barShareOfOneRm(rounded, 16), Math.round((rounded / 16) * 1000) / 10);
  assert.notEqual(barShareOfOneRm(rounded, 16), barShareOfOneRm(11.25, 16));
});

test('the explanation names the lb step for a pound lift and kg for a kilogram lift', () => {
  const set = lift().sets[0];
  assert.match(loadBasis(lift({ weightUnit: 'lb' }), set), /rounded up to 2\.5 lb increments/);
  assert.match(loadBasis(lift(), set), /rounded up to 1\.25 kg increments/);
});

test('the ramp-up table reads in pounds for a pound lift', () => {
  assert.equal(rampLoadLabel(lb(40), 50, { equipment: ['dumbbell'], weightUnit: 'lb' }), '20 lb');
  assert.equal(rampLoadLabel(20, 50, { equipment: ['dumbbell'], weightUnit: 'kg' }), '10 kg');
});

test('toggling the unit refills sets that still hold their fill-in, until a set is recorded', () => {
  const toggled = withWeightUnit(lift(), 'lb');
  assert.equal(toggled.sets[1].weight, String(plannedKg(11.25, 'lb')));
  const edited = lift();
  edited.sets[1].weight = '14';
  assert.equal(withWeightUnit(edited, 'lb').sets[1].weight, '14');
  const started = lift();
  started.sets[0].completedAt = 5;
  assert.equal(withWeightUnit(started, 'lb').sets[1].weight, '11.25');
});

const record = (exercise: WorkoutExercise, index: number, weight: number) => {
  exercise.sets[index].weight = String(weight);
  exercise.sets[index].completedAt = 1;
  return carryWeightForward(exercise, exercise.sets[index].id);
};
const weights = (exercise: WorkoutExercise) => exercise.sets.map((s) => Number(s.weight));

test('the owner example: 10 / 10 / 10, 15 on set 1, then 20 on set 2', () => {
  const start = lift({ equipment: ['barbell'] }, [10, 10, 10]);
  const one = record(start, 0, 15);
  assert.deepEqual(weights(one), [15, 15, 15]);
  const two = record(one, 1, 20);
  assert.deepEqual(weights(two), [15, 20, 20]);
  assert.deepEqual(two.sets.map((s) => s.plannedWeight), [10, 10, 10]);
});

test('a ramp keeps its shape: 40 / 50 / 60 with set 1 at 45 opens 55 and 65', () => {
  const one = record(lift({ equipment: ['barbell'] }, [40, 50, 60]), 0, 45);
  assert.deepEqual(weights(one), [45, 55, 65]);
});

test('a set edited by hand before it starts is never overwritten', () => {
  const start = lift({ equipment: ['barbell'] }, [10, 10, 10]);
  start.sets[1].weight = '12.5';
  const one = record(start, 0, 15);
  assert.deepEqual(weights(one), [15, 12.5, 15]);
});

test('a set recorded at the weight it opened on changes nothing', () => {
  const start = lift({ equipment: ['barbell'] }, [10, 10, 10]);
  const one = record(start, 0, 10);
  assert.deepEqual(weights(one), [10, 10, 10]);
});

test('a pound lift with straight sets copies the weight exactly, in pounds', () => {
  const start = withWeightUnit(lift({}, [lb(20), lb(20), lb(20)]), 'lb');
  const one = record(start, 0, lb(23.5));
  assert.deepEqual(
    one.sets.map((s) => loadLabel(s.weight, 'lb')),
    ['23.5 lb', '23.5 lb', '23.5 lb'],
  );
});

test('no 5 kg clamp: 5 / 5 / 5 with set 1 at 2.5 opens the later sets at 2.5', () => {
  const one = record(lift({ equipment: ['dumbbell'] }, [5, 5, 5]), 0, 2.5);
  assert.deepEqual(weights(one), [2.5, 2.5, 2.5]);
});

test('straight sets copy the recorded weight exactly: 12.3 from a 10 fill', () => {
  const one = record(lift({ equipment: ['barbell'] }, [10, 10, 10]), 0, 12.3);
  assert.deepEqual(one.sets.map((s) => s.weight), ['12.3', '12.3', '12.3']);
});

test('a bodyweight lift carries +3 kg as +3', () => {
  const start = lift({ exerciseType: 'bodyweight', equipment: [] }, [0, 0, 0]);
  const one = record(start, 0, 3);
  assert.deepEqual(weights(one), [3, 3, 3]);
});

test('a pound ramp rounds to 2.5 lb', () => {
  const start = lift({ weightUnit: 'lb' }, [lb(40), lb(50), lb(60)]);
  const one = record(start, 0, lb(46));
  assert.deepEqual(
    one.sets.map((s) => loadLabel(s.weight, 'lb')),
    ['46 lb', '55 lb', '65 lb'],
  );
});

test('a workout saved before the change still parses and carries nothing', () => {
  const old = lift({ equipment: ['barbell'] }, [10, 10]);
  for (const set of old.sets) {
    delete (set as { filledWeight?: string | null }).filledWeight;
  }
  assert.deepEqual(weights(record(old, 0, 15)), [15, 10]);
});

async function setup(t: { after(fn: () => void): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const f = loggingFixture();
  const scope = storage.account(f.connection.origin, f.connection.userId);
  let now = Date.now();
  const controller = new WorkoutJournalStore(scope, f.connection, f.uuid, () => now);
  await controller.initialize();
  await controller.sync();
  return { ...f, controller, advance: (ms: number) => (now += ms) };
}

test('recording a set carries its weight to the next set in the live store, in pounds', async (t) => {
  const f = await setup(t);
  const id = await f.controller.start(f.session, programId);
  assert.ok(id);
  const read = () => f.controller.getSnapshot().data.workouts[0].exercises[0];
  await f.controller.setWeightUnit(id, exerciseId, 'lb');
  const [a, b] = read().sets;
  assert.equal(a.weight, b.weight);
  f.controller.updateSet(id, exerciseId, a.id, 'weight', storedLoad('45', 'lb'));
  await f.controller.startSet(id, exerciseId, a.id);
  f.advance(30_000);
  assert.equal(await f.controller.recordSet(id, exerciseId, a.id), true);
  const after = read().sets;
  assert.equal(loadLabel(after[0].weight, 'lb'), '45 lb');
  assert.equal(after[1].weight, after[0].weight);
  assert.equal(after[1].filledWeight, after[1].weight);
  assert.equal(after[1].plannedWeight, b.plannedWeight);
});
