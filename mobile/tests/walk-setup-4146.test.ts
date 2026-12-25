import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4146: the walk set-up is one card with a row per number, and Start stays fixed with the total.
const dom = await loadDom([
  {
    from: here('../../src/shared/ui/NumericStepper.tsx'),
    to: here('./walk-screen-stubs-4146.ts'),
    specifiers: [
      '../../integrations/feedback/haptics',
      './AppButton',
      './Stack',
      './TextField',
      '../theme/ThemeProvider',
      './IconButton',
      './AppText',
    ],
  },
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
      '@trainingai/shared/walking/recommend-walk-pattern',
    ],
  },
]);
// After loadDom: the stubs hand on to the real stepper, which needs the redirects above.
const { started, steppers, world } = await import('./fixtures/walk-screen-stubs-4146.ts');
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
      ['Fast (min)', '3', 0, 30, undefined, true, true],
      ['Slow (min)', '3', 0, 30, undefined, true, true],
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

let drawn = 0;
let openedActivity = 0;
/** A fresh mount, with the screen's surroundings as the test sets them. */
async function show(over: Partial<typeof world> = {}) {
  Object.assign(world, { ready: true, busy: false, session: null, rec: null }, over);
  started.length = 0;
  await dom.act(async () =>
    dom.root.render(
      dom.h(WalkScreen, { key: drawn++, onBack: () => {}, openActivity: () => openedActivity++ }),
    ),
  );
}
const start = () => footer().querySelector('button')!;
const button = (name: string) => doc().querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!;
/** The buttons of the five block steppers; the step-rate ones never turned off. */
const stepButtons = () =>
  [...doc().querySelectorAll<HTMLButtonElement>('[aria-label^=Decrease], [aria-label^=Increase]')].filter(
    (b) => !b.getAttribute('aria-label')!.includes('spm'),
  );

test('the total is spoken in words', async () => {
  await show();
  assert.equal(start().getAttribute('aria-label'), 'Start walk · about 30 minutes');
});

test('Start is off until the saved set-up has been read', async () => {
  await show({ ready: false });
  assert.equal(start().disabled, true);
  await dom.act(async () => start().click());
  assert.equal(started.length, 0);
});

test('while a walk is starting the steppers are off and Start says it is busy', async () => {
  await show({ busy: true });
  assert.equal(start().getAttribute('aria-busy'), 'true');
  assert.ok(stepButtons().length > 0 && stepButtons().every((b) => b.disabled));
  await show();
  assert.equal(start().getAttribute('aria-busy'), 'false');
  assert.ok(stepButtons().some((b) => !b.disabled));
});

test('with an activity running the button resumes it and starts nothing', async () => {
  await show({ session: {} });
  assert.equal(start().textContent, 'Resume activity');
  openedActivity = 0;
  await dom.act(async () => start().click());
  assert.equal(openedActivity, 1);
  assert.equal(started.length, 0);
});

// #5180: the week's pick can be one steady 30-minute block, past what the stepper used to hold.
test('one tap on minus takes a 30-minute block to 29, and one on plus puts it back', async () => {
  await show({
    rec: {
      pattern: { id: 'easy_steps', label: 'Easy steps walk', fastMin: 0, slowMin: 0 },
      reason: 'Made-up reason',
    },
  });
  const slow = () => button('Slow (min)') as unknown as HTMLInputElement;
  assert.equal(slow().value, '30');
  assert.equal(button('Increase Slow (min)').disabled, true, '30 is the most a block can be');
  await dom.act(async () => button('Decrease Slow (min)').click());
  assert.equal(slow().value, '29');
  await dom.act(async () => button('Increase Slow (min)').click());
  assert.equal(slow().value, '30');
});
