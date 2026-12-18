import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { createElement, type ReactElement } from 'react';
import { lbsToKg } from '@trainingai/shared/workout/units';
import { createWorkout, type WorkoutExercise } from '../src/features/workouts/logging/workout.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

// #4912: the Ready card and the details sheet print the Plate loader's plates, in the lift's own unit.
const at = (path: string) => new URL(path, import.meta.url).href;
const parents = new Set([
  at('../src/features/workouts/components/ExerciseDetails.tsx'),
  at('../src/features/workouts/components/ExerciseReady.tsx'),
]);
const stubs = at('./fixtures/plates-superset-stubs.ts');
registerHooks({
  resolve(specifier, context, next) {
    const local = /^(\.\.\/)+shared\/.*$/.test(specifier) || /^\.\/(ExerciseHeading|WorkoutClocks|InjuryControls|PreviousSession)$/.test(specifier);
    if (context.parentURL && parents.has(context.parentURL) && (local || specifier === 'react-native'))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as { renderToStaticMarkup: (element: ReactElement) => string };
const { ExerciseDetails } = await import('../src/features/workouts/components/ExerciseDetails.tsx');
const { ExerciseReady } = await import('../src/features/workouts/components/ExerciseReady.tsx');
const words = (el: ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const f = loggingFixture();
const T = Date.UTC(2026, 10, 23, 2); // local midday in Brisbane
beforeEach(() => mock.timers.enable({ apis: ['Date'], now: T }));
afterEach(() => mock.timers.reset());

function setup(shownWeight: number, unit: 'kg' | 'lb') {
  const workout = createWorkout(f.session, programId, null, true, T, f.uuid);
  workout.isBaseline = false;
  const kg = unit === 'lb' ? lbsToKg(shownWeight) : shownWeight;
  const exercise: WorkoutExercise = {
    ...workout.exercises[0],
    exerciseType: 'weighted',
    equipment: ['barbell'],
    estimated1rm: 100,
    weightUnit: unit,
    sets: workout.exercises[0].sets.map((set) => ({ ...set, weight: String(kg), filledWeight: String(kg), plannedWeight: null, planned: null })),
  };
  return { workout, exercise, set: exercise.sets[0] };
}
const details = (w: number, unit: 'kg' | 'lb') => {
  const { workout, exercise, set } = setup(w, unit);
  return words(createElement(ExerciseDetails, { workout, exercise, set, onAdjust() {}, onHistory() {}, onCalculator() {} }));
};
const ready = (w: number, unit: 'kg' | 'lb') => {
  const { workout, exercise, set } = setup(w, unit);
  return words(createElement(ExerciseReady, { workout, exercise, set, onSkip() {}, onDetails() {} }));
};

for (const [name, show] of [['details sheet', details], ['Ready card', ready]] as const) {
  test(`${name}: kilograms name the unit on every plate and repeat plates`, () => {
    assert.match(show(140, 'kg'), /2 × 25 kg \+ 10 kg per side/);
  });
  test(`${name}: pounds use the pound set on a 45 lb bar`, () => {
    // 225 lb = 45 bar + 2 × 90: two 45s per side. Not "kg", not the kilogram set.
    const text = show(225, 'lb');
    assert.match(text, /2 × 45 lb per side/);
    assert.doesNotMatch(text, /per side.*\bkg\b/);
  });
  test(`${name}: the empty bar`, () => {
    assert.match(show(20, 'kg'), /Empty bar/);
    assert.match(show(45, 'lb'), /Empty bar/);
  });
  test(`${name}: a weight that cannot be made says so, in the lift's unit`, () => {
    assert.match(show(21, 'kg'), /cannot be made exactly, closest is 20 kg/);
    assert.match(show(46, 'lb'), /cannot be made exactly, closest is 45 lb/);
  });
}
