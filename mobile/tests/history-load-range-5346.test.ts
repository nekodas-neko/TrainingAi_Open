import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';
import { createWorkout } from '../src/features/workouts/logging/workout.ts';
import { storedLoad } from '../src/features/workouts/logging/preferences.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

// #5346: a day's history row shows the range of weights a lift's sets were done at, not the first
// one. The real screen; made-up lifts.
const at = (path: string) => new URL(path, import.meta.url).href;
const parents = new Set(
  [
    '../src/features/workouts/components/ExerciseHistory.tsx',
    '../src/features/workouts/screens/WorkoutHistoryScreen.tsx',
  ].map(at),
);
const stubs = at('./fixtures/unit-and-rm-stubs.ts');
const replaced =
  /^(react-native|(\.\.\/)+shared\/.*|\.\.\/components\/(ExerciseHistory|ResourceStatus)|\.\/(ResourceStatus|ExerciseHrTrendCard)|\.\.\/data\/(WorkoutDataProvider|HistoryQueueProvider|useWorkoutAction)|\.\.\/logging\/WorkoutJournalProvider|(\.\.\/)+health\/data\/HealthDataProvider)$/;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL && parents.has(context.parentURL) && replaced.test(specifier))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { state, journal } = await import(stubs);
const { HistoryDay } = await import('../src/features/workouts/screens/WorkoutHistoryScreen.tsx');

const words = (el: ReactElement) =>
  renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const storedPounds = (lb: string) => Number(storedLoad(lb, 'lb'));
const f = loggingFixture();
const workout = createWorkout(f.session, programId, null, true, Date.UTC(2026, 10, 23, 2), f.uuid);
const lift = workout.exercises[0];

/** The compact row's text for a lift done at these weights, one rep count each. */
function row(exerciseType: string, setWeights: number[], unit: 'kg' | 'lb' = 'kg') {
  journal.workouts = [{ ...workout, exercises: [{ ...lift, logId: 'log-1' }] }];
  state.units = { [lift.id]: unit };
  state.resources = {
    '/api/day-log': {
      date: '2026/11/16',
      exercises: [{
        name: 'Q5346 row', sessionName: 'Pull', exerciseType, weightKg: setWeights[0] ?? null, setWeights,
        sets: setWeights.length, reps: setWeights.map(() => 8), timeToCompleteSet: null, loggedAt: null,
        exerciseLogId: 'log-1', workoutSessionId: 'w-1',
      }],
    },
  };
  return words(createElement(HistoryDay, { date: '2026/11/16', compact: true, readOnly: true }));
}
// The row ends where the card's volume count begins.
const shows = (text: string, load: string) =>
  assert.match(text, new RegExp(`4 × 8 ${load.replace(/[+]/g, '\\+')} [\\d,.]+ (kg|t) volume`), `${load}: ${text}`);

test('sets at different weights read as a range, and at one weight as that weight', () => {
  shows(row('weighted', [50, 52.5, 55, 50]), '50–55 kg');
  shows(row('weighted', [50, 50, 50, 50]), '50 kg');
  shows(row('weighted', [storedPounds('110'), storedPounds('120'), storedPounds('120'), storedPounds('110')], 'lb'), '110–120 lb');
});

test('bodyweight and assisted lifts keep the added or taken-off weight', () => {
  shows(row('bodyweight', [0, 0, 0, 0]), 'BW');
  shows(row('bodyweight', [10, 10, 10, 10]), 'BW +10 kg');
  shows(row('bodyweight', [0, 5, 10, 10]), 'BW +0–10 kg');
  shows(row('bodyweight', [-20, -20, -20, -20]), 'BW -20 kg');
  shows(row('bodyweight', [-20, -15, -10, -10]), 'BW -20 kg to -10 kg');
});
