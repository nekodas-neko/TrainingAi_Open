import test from 'node:test';
import assert from 'node:assert/strict';
import { CompleteWorkoutPayloadSchema } from '@trainingai/shared/workout/complete-payload';
import { LogExercisePayloadSchema } from '@trainingai/shared/workout/log-payload';
import {
  addLift,
  createEmptyWorkout,
  emptyJournal,
  finishWorkout,
  isNoProgram,
  mutationFor,
  openJournal,
  removeLift,
  withNextSet,
  type WorkoutRecord,
} from '../src/features/workouts/logging/workout.ts';
import { workoutFlow } from '../src/features/workouts/logging/flow.ts';
import { effortQuestionExercises } from '../src/features/workouts/logging/effort.ts';
import { setsRemain } from '../src/features/workouts/logging/logger-copy.ts';

const identity = { origin: 'https://example.test', userId: 'user-1' };
const NOW = Date.UTC(2026, 11, 24, 2, 0, 0);
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const row = {
  name: 'Made-up Row',
  muscles: ['lats'],
  mainMuscles: ['lats'],
  secondaryMuscles: [],
  equipment: ['cable'],
  instructions: null,
  exerciseType: 'weighted' as const,
};

function logFirstSet(workout: WorkoutRecord, weight: string, reps: string): WorkoutRecord {
  const exercise = workout.exercises[0];
  const logged = {
    ...workout,
    exercises: [
      {
        ...exercise,
        sets: exercise.sets.map((set, index) =>
          index === 0 ? { ...set, weight, reps, completedAt: NOW + 60_000 } : set,
        ),
      },
      ...workout.exercises.slice(1),
    ],
  };
  return withNextSet(logged, exercise.id, uuid);
}

const reopen = (workout: WorkoutRecord) =>
  openJournal(JSON.stringify({ ...emptyJournal(identity), workouts: [workout] }), identity, NOW + 120_000)
    .journal;

test('an empty workout starts with no plan and survives being reopened', () => {
  const workout = createEmptyWorkout('Australia/Brisbane', NOW, uuid);
  assert.equal(workout.sessionName, 'Workout');
  assert.equal(isNoProgram(workout), true);
  assert.deepEqual(workout.exercises, []);
  assert.equal(workoutFlow(workout).stage, 'review');
  const journal = reopen(workout);
  assert.equal(journal.setAside.length, 0);
  assert.deepEqual(journal.workouts, [workout]);
});

test('an added lift invents no weight or reps, and a bodyweight one starts with no load', () => {
  const workout = addLift(createEmptyWorkout(null, NOW, uuid), row, uuid);
  assert.deepEqual(
    workout.exercises[0].sets.map((set) => [set.weight, set.reps, set.planned, set.rpe]),
    [['', '', null, null]],
  );
  const body = addLift(workout, { ...row, name: 'Made-up Dip', exerciseType: 'bodyweight' }, uuid);
  assert.equal(body.exercises[1].sets[0].weight, '0');
  assert.equal(reopen(body).workouts.length, 1);
});

test('the next set opens on what was just logged, and no effort question is asked', () => {
  let workout = addLift(createEmptyWorkout(null, NOW, uuid), row, uuid);
  workout = logFirstSet(workout, '40', '9');
  assert.deepEqual(
    workout.exercises[0].sets.map((set) => [set.weight, set.reps, set.completedAt !== null]),
    [['40', '9', true], ['40', '9', false]],
  );
  assert.deepEqual(effortQuestionExercises(workout, workout.exercises[0].id), []);
  assert.equal(setsRemain(workout), false);
});

test('a lift can be removed until it has a logged set', () => {
  const added = addLift(createEmptyWorkout(null, NOW, uuid), row, uuid);
  const removed = removeLift(added, added.exercises[0].id);
  assert.deepEqual(removed.exercises, []);
  assert.equal(reopen(removed).workouts.length, 1);
  const logged = logFirstSet(added, '40', '9');
  assert.throws(() => removeLift(logged, logged.exercises[0].id), /cannot be removed/);
});

test('finishing needs a logged set, and the upload names no session and says it has no program', () => {
  const added = addLift(createEmptyWorkout(null, NOW, uuid), row, uuid);
  assert.throws(() => finishWorkout(added, NOW + 90_000), /at least one set/);
  const two = addLift(added, { ...row, name: 'Made-up Curl' }, uuid);
  const done = finishWorkout(logFirstSet(two, '40', '9'), NOW + 90_000);
  // The lift with nothing logged is not uploaded.
  assert.deepEqual(done.pending.map((item) => item.domain), ['workout_log', 'complete_workout']);
  const log = LogExercisePayloadSchema.parse(mutationFor(done, done.pending[0]).payload);
  assert.equal(log.noProgram, true);
  assert.equal(log.sessionId, undefined);
  assert.equal(log.sessionName, 'Workout');
  assert.deepEqual([log.weights, log.reps, log.progressionStyle, log.rpeValues], [[40], [9], undefined, undefined]);
  const finish = CompleteWorkoutPayloadSchema.parse(mutationFor(done, done.pending[1]).payload);
  assert.equal(finish.planGeneratedAt, null);
  assert.equal(reopen(done).setAside.length, 0);
});

test('a workout with a program still needs its session and at least one exercise', () => {
  const empty = createEmptyWorkout(null, NOW, uuid);
  for (const broken of [
    { ...empty, programId: uuid(), sessionId: uuid() },
    { ...empty, programId: uuid() },
  ]) {
    const journal = reopen(broken);
    assert.equal(journal.workouts.length, 0);
    assert.equal(journal.setAside.length, 1);
  }
});
