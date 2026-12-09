import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4387: the set screen's injury controls do no work for an exercise with no injury, and ask for
// the exercise library only when the swap sheet opens. The real InjuryControls runs in a DOM with
// the data providers replaced (fixtures/injury-controls-stubs.ts).
const stubs = here('./injury-controls-stubs.ts');
const file = here('../../src/features/workouts/components/InjuryControls.tsx');
const dom = await loadDom([
  {
    from: file,
    to: stubs,
    specifiers: [
      '@trainingai/shared/workout/injury-substitution',
      '../../../shared/ui',
      '../data/WorkoutDataProvider',
      '../logging/WorkoutJournalProvider',
      '../data/useWorkoutAction',
      './ResourceStatus',
    ],
  },
]);
const { InjuryControls } = await import(file);
const { mock } = (await import(stubs)) as typeof import('./fixtures/injury-controls-stubs.ts');
const { h, act, root, wait } = dom;

const injury = (muscleName: string) => ({
  id: 'i1',
  userId: 'u1',
  muscleName,
  severity: 'mild',
  notes: null,
  startedDate: '2026-11-01',
  resolvedDate: null,
  createdAt: '',
  updatedAt: '',
});
const entry = (id: string, name: string, main: string, secondary: string[] = []) => ({
  id,
  name,
  equipment: ['Cable'],
  instructions: null,
  exerciseType: 'weighted',
  muscles: [{ muscle: main, role: 'main' }, ...secondary.map((muscle) => ({ muscle, role: 'secondary' }))],
});
const library = {
  exercises: [
    entry('l1', 'Test fly', 'chest'),
    entry('l2', 'Test press', 'chest', ['triceps']),
    entry('l3', 'Test raise', 'shoulders'),
  ],
};
const exercise = {
  id: 'e1',
  name: 'Test bench',
  mainMuscles: ['chest'],
  muscles: ['chest', 'triceps'],
  secondaryMuscles: ['triceps'],
};
const workout = { id: 'w1', runningSet: null };
const page = () => document.body.textContent ?? '';
const button = (text: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement | undefined;
const settle = () => act(async () => wait(50));

function reset(over: Partial<typeof mock> = {}) {
  Object.assign(mock, {
    injuries: { data: [], error: null },
    library: { data: null, error: null, loading: false },
    resourceCalls: [],
    substitutionCalls: 0,
    ...over,
  });
}
const show = async () => {
  await act(async () => root.render(h(InjuryControls, { workout, exercise, onSkip() {} })));
  await settle();
};
const open = async () => {
  await act(async () => {
    button('Swap')!.click();
    await wait(0);
  });
  await settle();
};

test('with no injury it renders nothing and never computes alternatives', async () => {
  reset({ library: { data: library, error: null, loading: false } });
  await show();
  assert.equal(page(), '');
  assert.equal(mock.substitutionCalls, 0);
});

test('an injury to another muscle also renders nothing and computes nothing', async () => {
  reset({ injuries: { data: [injury('calves')], error: null } });
  await show();
  assert.equal(page(), '');
  assert.equal(mock.substitutionCalls, 0);
});

test('the library is asked for only once the swap sheet opens', async () => {
  reset({ injuries: { data: [injury('triceps')], error: null }, library: { data: library, error: null, loading: false } });
  await show();
  const libraryCalls = () => mock.resourceCalls.filter((call) => call.name === 'library');
  assert.ok(libraryCalls().length > 0 && libraryCalls().every((call) => call.enabled === false));
  await open();
  assert.equal(libraryCalls().at(-1)!.enabled, true);
});

test('with an injury and the library loaded the sheet lists the same safe swaps', async () => {
  reset({ injuries: { data: [injury('triceps')], error: null }, library: { data: library, error: null, loading: false } });
  await show();
  await open();
  assert.match(page(), /Injury: triceps/);
  assert.ok(button('Test fly'), 'a chest exercise with no triceps is offered');
  assert.equal(button('Test press'), undefined, 'one that uses the injured muscle is not');
  assert.equal(button('Test raise'), undefined, 'one that shares no main muscle is not');
});

test('opening the sheet before the library has loaded shows the loading state, not an empty list', async () => {
  reset({ injuries: { data: [injury('triceps')], error: null }, library: { data: null, error: null, loading: true } });
  await show();
  await open();
  assert.match(page(), /Loading…/);
  assert.doesNotMatch(page(), /No alternative avoids/);
  assert.equal(button('Skip exercise'), undefined);
});

test('a loaded library with no safe swap still says so and offers the skip', async () => {
  reset({ injuries: { data: [injury('chest')], error: null }, library: { data: library, error: null, loading: false } });
  await show();
  await open();
  assert.match(page(), /No alternative avoids/);
  assert.ok(button('Skip exercise'));
});

test('alternatives are computed once for the same data, not on every render', async () => {
  reset({ injuries: { data: [injury('triceps')], error: null }, library: { data: library, error: null, loading: false } });
  await show();
  await show();
  await show();
  assert.equal(mock.substitutionCalls, 1);
});

test('the first frame of an unloaded library is the loading state, never "unavailable"', async () => {
  // With nothing saved, the read has not published loading: true when the sheet first draws.
  reset({ injuries: { data: [injury('triceps')], error: null }, library: { data: null, error: null, loading: false } });
  await show();
  await open();
  assert.match(page(), /Loading…/);
  assert.doesNotMatch(page(), /unavailable/);
  assert.equal(button('Skip exercise'), undefined);
});

test('a library that failed to load still lets an injured person skip the exercise', async () => {
  reset({
    injuries: { data: [injury('triceps')], error: null },
    library: { data: null, error: 'Could not load the exercise library.', loading: false },
  });
  await show();
  await open();
  assert.match(page(), /unavailable/);
  assert.match(page(), /Swaps cannot be listed without the exercise library/);
  assert.doesNotMatch(page(), /No alternative avoids/);
  assert.ok(button('Skip exercise'), 'the skip is offered when no swap can be');
});
