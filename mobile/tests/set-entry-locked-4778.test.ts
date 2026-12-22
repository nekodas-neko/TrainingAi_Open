import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';
import { createWorkout } from '../src/features/workouts/logging/workout.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

// #4778: while an action saves, the store refuses edits to a logged set, so that set's wheels hold
// still instead of showing a number that is never kept. A set still being entered stays live.
const card = new URL('../src/features/workouts/components/SetEntry.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/set-entry-stubs.ts', import.meta.url).href;
const stubbed = new Set([
  'react-native',
  '../../../shared/ui',
  '../../../shared/theme/ThemeProvider',
  '../../../integrations/feedback/haptics',
  '../logging/WorkoutJournalProvider',
  './VoiceLogButton',
  '../voice/voice',
  '../voice/useVoiceEngine',
]);
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === card && stubbed.has(specifier)) return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { SetEntry } = await import(card);
const { journalState } = (await import(stubs)) as { journalState: { busy: boolean } };

const f = loggingFixture();
const workout = createWorkout(f.session, programId, null, true, Date.now(), f.uuid);
const exercise = workout.exercises[0];
const wheels = (busy: boolean, completedAt: number | null) => {
  journalState.busy = busy;
  try {
    const set = { ...exercise.sets[0], completedAt };
    const html = renderToStaticMarkup(createElement(SetEntry, { workout, exercise, set, index: 0 }));
    return [...html.matchAll(/data-ui="(NumberWheel|RepCounter)"[^>]*?(data-disabled="true")?>/g)].map(
      (m) => `${m[1]}${m[2] ? ' locked' : ''}`,
    );
  } finally {
    journalState.busy = false;
  }
};

test('a logged set holds its wheels while an action saves', () => {
  assert.deepEqual(wheels(true, 1_800_000_000_000), ['NumberWheel locked', 'RepCounter locked']);
});

test('a set still being entered keeps its wheels live while an action saves', () => {
  assert.deepEqual(wheels(true, null), ['NumberWheel', 'RepCounter']);
});

test('a logged set can be corrected once nothing is saving', () => {
  assert.deepEqual(wheels(false, 1_800_000_000_000), ['NumberWheel', 'RepCounter']);
});
