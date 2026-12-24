// #4155: the set chips show an answer only when it was tapped, and the question reads as three
// choices with one selected, for a screen reader too. Rendered with react-native-web's DOM.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createElement, type ReactElement } from 'react';
import { createWorkout } from '../src/features/workouts/logging/workout.ts';
import { loggingFixture, programId } from './logging-fixture.ts';

const card = new URL('../src/features/workouts/components/SetRecapGrid.tsx', import.meta.url).href;
const stubs = new URL('./fixtures/set-effort-stubs-4155.ts', import.meta.url).href;
const stubbed = new Set([
  '../../../shared/ui',
  '../../../shared/ui/Pressable',
  '../../../shared/theme/ThemeProvider',
]);
registerHooks({
  resolve(specifier, context, next) {
    // `react-native` from anywhere: the duration format's module imports it too.
    if (specifier === 'react-native' || (context.parentURL === card && stubbed.has(specifier)))
      return { url: stubs, shortCircuit: true };
    return next(specifier, context);
  },
});
const server = 'react-dom/server';
const { renderToStaticMarkup } = (await import(server)) as {
  renderToStaticMarkup: (element: ReactElement) => string;
};
const { SetRecapGrid } = await import(card);

test('a chip carries its answer only when the lifter tapped one', () => {
  const f = loggingFixture();
  const workout = createWorkout(f.session, programId, null, true, Date.now(), f.uuid);
  const [first, second] = workout.exercises[0].sets;
  const recorded = { weight: '40', reps: '8', completedAt: Date.now() };
  const exercise = {
    ...workout.exercises[0],
    sets: [
      { ...first, ...recorded, effort: 1 as const },
      { ...second, ...recorded, effortShown: 'rest' as const },
    ],
  };
  const html = renderToStaticMarkup(
    createElement(SetRecapGrid, { exercise, running: false, onEdit: () => {} }),
  );
  assert.match(html, /aria-label="Edit recorded set 1, felt harder"/);
  assert.match(html, /aria-label="Edit recorded set 2"/);
  assert.equal(html.match(/>Harder</g)?.length, 1);
  assert.doesNotMatch(html, /As expected/);
  // The word sits where the set's duration was, on the chip's first line, so a tap adds no line.
  const timed = {
    ...exercise,
    sets: exercise.sets.map((set) => ({ ...set, startedAt: recorded.completedAt - 42_000 })),
  };
  const chips = renderToStaticMarkup(
    createElement(SetRecapGrid, { exercise: timed, running: false, onEdit: () => {} }),
  ).split('<button').slice(1);
  assert.match(chips[0], /1 ✓<\/span><span>Harder<\/span><\/div>/);
  assert.doesNotMatch(chips[0], /0:42/);
  assert.match(chips[1], /2 ✓<\/span><span>0:42<\/span><\/div>/);
});
