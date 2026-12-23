import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4387: the Exercise library builds its two filter lists when the library changes, not on every
// keystroke in the search box. The real screen runs in a DOM (fixtures/exercise-library-stubs.ts).
const stubs = here('./exercise-library-stubs.ts');
const file = here('../../src/features/workouts/screens/ExerciseLibraryScreen.tsx');
const dom = await loadDom([
  {
    from: file,
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../components/WorkoutLayout',
      '../components/ResourceStatus',
      '../components/ExerciseHeading',
      '../components/ExerciseHistory',
      '../data/WorkoutDataProvider',
      '../data/useLastSetLines',
    ],
  },
]);
const { ExerciseLibraryScreen } = await import(file);
const { mock } = (await import(stubs)) as typeof import('./fixtures/exercise-library-stubs.ts');
const { h, act, root, wait } = dom;

const entry = (id: string, name: string, equipment: string[], muscles: string[]) => ({
  id,
  name,
  equipment,
  instructions: null,
  exerciseType: 'weighted',
  muscles: muscles.map((muscle, i) => ({ muscle, role: i === 0 ? 'main' : 'secondary' })),
});
const library = {
  exercises: [
    entry('a', 'Test press', ['Barbell'], ['chest', 'triceps']),
    entry('b', 'Test row', ['Cable', 'Barbell'], ['back']),
    entry('c', 'Test curl', ['Dumbbell'], ['biceps']),
  ],
};
const text = () => document.body.textContent ?? '';
const type = async (value: string) => {
  const input = document.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    await wait(0);
  });
};

test('both filter lists keep their identity while the search text changes', async () => {
  mock.data = library;
  mock.pickerOptions = {};
  await act(async () => root.render(h(ExerciseLibraryScreen, { onBack() {} })));
  await type('t');
  await type('te');
  await type('tes');
  for (const label of ['Equipment', 'Muscle']) {
    const seen = mock.pickerOptions[label];
    assert.ok(seen.length >= 4, `${label} rendered after each keystroke`);
    assert.ok(seen.every((options) => options === seen[0]), `${label} options were rebuilt`);
  }
});

test('the filter lists hold the same options as before: All, then each value, muscles sorted', async () => {
  mock.data = library;
  mock.pickerOptions = {};
  await act(async () => root.render(h(ExerciseLibraryScreen, { onBack() {} })));
  const equipment = mock.pickerOptions.Equipment.at(-1)!.map((o: any) => o.value);
  const muscle = mock.pickerOptions.Muscle.at(-1)!.map((o: any) => o.value);
  assert.deepEqual(equipment, ['all', 'Barbell', 'Cable', 'Dumbbell']);
  assert.deepEqual(muscle, ['all', 'back', 'biceps', 'chest', 'triceps']);
});

test('search narrows the list and the empty library lists nothing', async () => {
  mock.data = library;
  await act(async () => root.render(h(ExerciseLibraryScreen, { onBack() {} })));
  assert.match(text(), /3 exercises/);
  await type('row');
  assert.match(text(), /1 exercise/);
  mock.data = null;
  await act(async () => root.render(h('div')));
  await act(async () => root.render(h(ExerciseLibraryScreen, { onBack() {} })));
  assert.match(text(), /0 exercises/);
});

// #4708 item 6: the list is a FlatList of memoised rows.
test('a search that keeps every row does not re-render the rows, and one that changes them does', async () => {
  mock.data = library;
  await act(async () => root.render(h('div')));
  await act(async () => root.render(h(ExerciseLibraryScreen, { onBack() {} })));
  const before = mock.rowRenders;
  await type('t');
  await type('te');
  await type('tes');
  assert.equal(mock.rowRenders, before, 'rows kept their render across keystrokes that keep them all');
  await type('row');
  assert.match(text(), /1 exercise/);
  assert.ok(!text().includes('Test curl'), 'a filtered-out row is gone');
  assert.ok(text().includes('Test row'), 'the matching row is still there');
});

test('a long library mounts a window of rows, not all of them', async () => {
  mock.data = {
    exercises: Array.from({ length: 300 }, (_, i) => entry(`id${i}`, `Test move ${i}`, ['Cable'], ['back'])),
  };
  await act(async () => root.render(h('div')));
  mock.rowRenders = 0;
  await act(async () => root.render(h(ExerciseLibraryScreen, { onBack() {} })));
  assert.match(text(), /300 exercises/);
  assert.ok(mock.rowRenders > 0 && mock.rowRenders < 100, `mounted ${mock.rowRenders} rows of 300`);
});
