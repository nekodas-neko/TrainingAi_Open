import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { started, steppers } from './fixtures/walk-screen-stubs-4146.ts';

// #4146: the walk set-up is one card with a row per number, and Start stays fixed with the total.
const dom = await loadDom([
  {
    from: here('../../src/features/activities/screens/WalkScreen.tsx'),
    to: here('./walk-screen-stubs-4146.ts'),
    specifiers: [
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../../health/data/HealthDataProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../../workouts/data/useWorkoutDraft',
      '../../workouts/data/useWorkoutAction',
      '../data/ActivityProvider',
      '../data/models',
    ],
  },
]);
const { WalkScreen } = await import('../src/features/activities/screens/WalkScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
after(async () => {
  await dom.act(async () => dom.root.render(null));
});
const footer = () => doc().querySelector('footer')!;
const card = () => doc().querySelector('section')!.textContent!;
const set = (label: string, value: string) =>
  dom.act(async () => steppers.get(label)!.onChange(value));

test('one card holds the summary, every ready-made walk and a one-line stepper per number', async () => {
  await dom.act(async () =>
    dom.root.render(dom.h(WalkScreen, { onBack: () => {}, openActivity: () => {} })),
  );
  assert.match(card(), /^Today’s walkLong5 × 3 min fast \/ 3 min slow · about 30 min/);
  assert.deepEqual(
    [...doc().querySelectorAll('nav button')].map((chip) => chip.textContent),
    ['Today', 'Long', 'Short', 'Custom'],
  );
  assert.deepEqual(
    [...steppers].map(([label, s]) => [label, s.value, s.min, s.max, s.step, s.inline, s.hideLabel]),
    [
      ['Sets', '5', 1, 12, undefined, true, true],
      ['Fast (min)', '3', 0, 10, undefined, true, true],
      ['Slow (min)', '3', 0, 10, undefined, true, true],
      ['Warm-up (min)', '0', 0, 10, undefined, true, true],
      ['Cool-down (min)', '0', 0, 10, undefined, true, true],
      ['Fast spm ≥', String(steppers.get('Fast spm ≥')!.value), 60, 200, 5, true, true],
      ['Slow spm ≤', String(steppers.get('Slow spm ≤')!.value), 40, 160, 5, true, true],
    ],
  );
  assert.equal(footer().textContent, 'Start walk · about 30 min', 'Start is in the fixed footer');
});

test('a second tap on the chosen walk leaves it chosen', async () => {
  await dom.click('Long');
  assert.equal(doc().querySelector('[aria-pressed=true]')!.textContent, 'Long');
});

test('the numbers on the screen reach the start call unchanged', async () => {
  await dom.click('Short');
  assert.equal(footer().textContent, 'Start walk · about 18 min');
  await set('Sets', '4');
  await set('Fast (min)', '5');
  await set('Slow (min)', '2');
  await set('Warm-up (min)', '1');
  await set('Cool-down (min)', '2');
  await set('Fast spm ≥', '135');
  await set('Slow spm ≤', '95');
  await set('Sets', '13');
  await dom.click('Treadmill · no GPS distance or pace');
  assert.match(card(), /Custom4 × 5 min fast \/ 2 min slow · about 31 min/);
  await dom.click('Start walk · about 31 min');
  assert.deepEqual(started[0][1], {
    kind: 'walk',
    saved: false,
    config: {
      sets: 4,
      fastSec: 300,
      slowSec: 120,
      warmupSec: 60,
      cooldownSec: 120,
      fastCadenceSpm: 135,
      slowCadenceSpm: 95,
      treadmill: true,
    },
  });
  assert.equal((started[0][0] as { id: string }).id, 'treadmill');
});
