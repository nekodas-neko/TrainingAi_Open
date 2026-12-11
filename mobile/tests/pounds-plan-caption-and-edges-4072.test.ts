import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';
import { lbsToKg } from '@trainingai/shared/workout/units';
import { carryWeightForward } from '../src/features/workouts/logging/carry.ts';
import { plannedKg, withWeightUnit } from '../src/features/workouts/logging/targets.ts';
import { createWorkout, type WorkoutExercise } from '../src/features/workouts/logging/workout.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

// #4072 review fixes: the AMRAP caption on a pounds lift, a deload exercise, a unit switch after a
// recorded set, and the ramp table after a carry. ExerciseDetails renders with the plain-HTML stubs.
const at = (path: string) => new URL(path, import.meta.url).href;
const parent = at('../src/features/workouts/components/ExerciseDetails.tsx');
const stubs = at('./fixtures/unit-and-rm-stubs.ts');
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === parent && /^(\.\.\/)+shared\/.*$/.test(specifier))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { ExerciseDetails } = await import('../src/features/workouts/components/ExerciseDetails.tsx');
const words = (el: ReactElement) =>
  renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const f = loggingFixture();
const T = Date.UTC(2026, 10, 23, 2);
function setup(unit: 'kg' | 'lb', intensityMode: 'full' | 'deload' = 'full') {
  const workout = createWorkout(f.session, programId, null, true, T, f.uuid);
  workout.isBaseline = false;
  workout.intensityMode = intensityMode;
  const planned = unit === 'lb' ? lbsToKg(22.4) : 22.4; // 22.4 lb is not a dumbbell: plans up to 22.5
  const exercise: WorkoutExercise = {
    ...workout.exercises[0],
    exerciseType: 'weighted',
    equipment: ['dumbbell'],
    estimated1rm: 40,
    lastSetMode: 'amrap',
    weightUnit: unit,
    sets: workout.exercises[0].sets.map((set, i) => {
      const weight = String(plannedKg(planned, unit));
      return { ...set, weight, filledWeight: weight, plannedWeight: planned, completedAt: null,
        planned: set.planned ? { ...set.planned, number: i } : set.planned };
    }),
  };
  return { workout, exercise };
}
const render = (workout: ReturnType<typeof setup>['workout'], exercise: WorkoutExercise, set = exercise.sets.at(-1)) =>
  words(createElement(ExerciseDetails, { workout, exercise, set, onAdjust() {}, onHistory() {}, onCalculator() {} }));

test('the AMRAP caption shows on a pounds lift at its plan, and hides once a carry moved the weight', () => {
  const { workout, exercise } = setup('lb');
  assert.match(render(workout, exercise), /= maintain 1RM/);
  const last = exercise.sets.at(-1)!;
  const moved = { ...exercise, sets: exercise.sets.map((s) => (s === last ? { ...s, weight: String(lbsToKg(30)) } : s)) };
  assert.doesNotMatch(render(workout, moved), /= maintain 1RM/);
});

test('the AMRAP caption still shows on a kilogram lift at its plan', () => {
  const { workout, exercise } = setup('kg');
  assert.match(render(workout, exercise), /= maintain 1RM/);
});

test('a deload exercise carries like any other', () => {
  const { exercise } = setup('kg', 'deload');
  exercise.sets[0].weight = '17';
  exercise.sets[0].completedAt = 1;
  const carried = carryWeightForward(exercise, exercise.sets[0].id);
  assert.ok(carried.sets.slice(1).every((s) => s.weight === '17' && s.plannedWeight === 22.4));
});

test('switching the unit after a recorded set does not re-carry or corrupt later sets', () => {
  const { exercise } = setup('kg');
  exercise.sets[0].weight = '17';
  exercise.sets[0].completedAt = 1;
  const carried = carryWeightForward(exercise, exercise.sets[0].id);
  const before = carried.sets.map((s) => [s.weight, s.filledWeight, s.plannedWeight]);
  const switched = withWeightUnit(carried, 'lb');
  assert.equal(switched.weightUnit, 'lb');
  assert.deepEqual(switched.sets.map((s) => [s.weight, s.filledWeight, s.plannedWeight]), before);
});

test('the ramp table reads off the carried working load', () => {
  const { workout, exercise } = setup('lb');
  const sets = exercise.sets.map((s, i) => (i === 0 ? { ...s, weight: String(lbsToKg(30)), completedAt: 1 } : s));
  const carried = carryWeightForward({ ...exercise, sets }, sets[0].id);
  const next = carried.sets[1];
  assert.equal(next.weight, String(lbsToKg(30)));
  const shown = render(workout, carried, next);
  assert.match(shown, /Suggested ramp-up loads/);
  assert.match(shown, /15 lb × 5 reps/);
  assert.match(shown, /22\.5 lb × 3 reps/);
  assert.match(shown, /30 lb × 1 rep/);
});
