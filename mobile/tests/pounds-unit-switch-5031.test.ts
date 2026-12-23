import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lbsToKg } from '@trainingai/shared/workout/units';
import { plannedKg, withWeightUnit } from '../src/features/workouts/logging/targets.ts';
import { createWorkout, mutationFor, type WorkoutExercise } from '../src/features/workouts/logging/workout.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

// #5031: switching a lift between kg and lb mid-workout changes no weight, so the upload says what the
// phone showed for each set. Made-up numbers.
const T = Date.UTC(2026, 10, 23, 2);
const RAW = 7.5;
const POUNDS = lbsToKg(17.5);

function start() {
  const f = loggingFixture();
  let n = 0;
  const uuid = () => `53000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const workout = createWorkout(f.session, programId, null, true, T, uuid);
  const exercise = workout.exercises[0];
  const planned = { ...exercise.sets[0].planned!, percent: 20, reps: 8 };
  Object.assign(exercise, { exerciseType: 'weighted', equipment: ['dumbbell'], estimated1rm: 37.5 });
  exercise.sets = [0, 1, 2].map((i) => ({
    ...exercise.sets[0],
    id: `54000000-0000-4000-8000-00000000000${i}`,
    planned,
    plannedWeight: RAW,
    weight: String(RAW),
    filledWeight: String(RAW),
  }));
  return { workout, exercise };
}

/** Records set `i` at whatever it holds. */
const record = (exercise: WorkoutExercise, i: number) => ({
  ...exercise,
  sets: exercise.sets.map((set, at) =>
    at === i ? { ...set, startedAt: T + i * 60_000, completedAt: T + i * 60_000 + 20_000 } : set,
  ),
});
function upload(workout: ReturnType<typeof start>['workout'], exercise: WorkoutExercise) {
  const body = mutationFor(
    { ...workout, exercises: [exercise, ...workout.exercises.slice(1)] },
    { id: exercise.logId, domain: 'workout_log', exerciseId: exercise.id },
  ).payload as { weights: number[]; plannedWeights: number[] };
  return body;
}
const all = (exercise: WorkoutExercise) => [0, 1, 2].reduce(record, exercise);
const weights = (exercise: WorkoutExercise) => exercise.sets.map((set) => Number(set.weight));

test('pounds to kilograms after a recorded set uploads the pound plan the remaining sets still show', () => {
  const { workout, exercise } = start();
  const pounds = record(withWeightUnit(exercise, 'lb'), 0);
  const kilos = withWeightUnit(pounds, 'kg');
  assert.deepEqual(weights(kilos), weights(pounds), 'no weight on the screen changes');
  const body = upload(workout, all(kilos));
  assert.deepEqual(body.weights, [POUNDS, POUNDS, POUNDS]);
  assert.deepEqual(body.plannedWeights, [POUNDS, POUNDS, POUNDS]);
});

test('and back to pounds again keeps the same plan', () => {
  const { workout, exercise } = start();
  const back = withWeightUnit(withWeightUnit(record(withWeightUnit(exercise, 'lb'), 0), 'kg'), 'lb');
  assert.deepEqual(upload(workout, all(back)).plannedWeights, [POUNDS, POUNDS, POUNDS]);
});

test('kilograms to pounds after a recorded set keeps the raw plan, also for a set done lighter', () => {
  const { workout, exercise } = start();
  const pounds = withWeightUnit(record(exercise, 0), 'lb');
  assert.deepEqual(weights(pounds), [RAW, RAW, RAW]);
  const lighter = { ...pounds, sets: pounds.sets.map((set, i) => (i === 2 ? { ...set, weight: '5' } : set)) };
  assert.deepEqual(upload(workout, all(lighter)).plannedWeights, [RAW, RAW, RAW]);
  assert.deepEqual(upload(workout, all(withWeightUnit(lighter, 'kg'))).plannedWeights, [RAW, RAW, RAW]);
});

test('switched before any set is recorded, the sets and the plan follow the new unit', () => {
  const { workout, exercise } = start();
  const pounds = withWeightUnit(exercise, 'lb');
  assert.equal(plannedKg(RAW, 'lb'), POUNDS);
  assert.deepEqual(upload(workout, all(pounds)).plannedWeights, [POUNDS, POUNDS, POUNDS]);
  const kilos = withWeightUnit(pounds, 'kg');
  assert.deepEqual(weights(kilos), [RAW, RAW, RAW]);
  assert.deepEqual(upload(workout, all(kilos)).plannedWeights, [RAW, RAW, RAW]);
});
