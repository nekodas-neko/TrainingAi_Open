import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, gate, keyOf, reads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { eatingWindowSpec } from '../src/features/trials/data/eating-window.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { MEAL_SLOTS_BASIS, mealList, slotRows } from '../src/features/trials/data/meal-slots.ts';
import { mealSessionsSpec } from '../src/features/trials/data/meal-sessions.ts';
import { nutrientDaysSpec } from '../src/features/trials/data/nutrient-days.ts';
import { proteinView, weekDates } from '../src/features/trials/data/protein-meals.ts';
import { proteinReadsFrom } from '../src/features/trials/data/protein-store-reads.ts';
import { emptyNutrition } from '../src/features/nutrition/data/NutritionStore.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 3: Eating window, Calories by meal slot, Protein by meal and Meals around training are one screen.
// Made-up meals and figures. The protein body's own states are covered by trials-save-note-screens-4874.
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];

const meal = (id: string, name: string, sortOrder: number) => ({ id, name, sortOrder });
const MEALS = [meal('b', 'Breakfast', 1), meal('l', 'Lunch', 2)];
const WEEK = [
  { date: '2026-12-16', logs: [{ mealTypeId: 'b', proteinG: 32 }, { mealTypeId: 'l', proteinG: 20 }] },
  { date: '2026-12-17', logs: [{ mealTypeId: 'b', proteinG: 28 }] },
];
const SLOTS = [{ name: 'Breakfast', avgKcal: 510, days: 9 }, { name: 'Snack', avgKcal: 150, days: 3 }];

test('one list of meals: each slot in the person’s order with the figures the old screens showed, and no zero for a missing one', () => {
  const view = proteinView(MEALS, WEEK, '2026-12-17', 30);
  const eaten = slotRows(SLOTS);
  const rows = mealList(MEALS, view.week, eaten, 30);
  assert.deepEqual(rows.map((row) => [row.name, row.kcal, row.lines]), [
    ['Breakfast', '510 kcal', ['Protein 30 g · 2 days · reached', 'Calories over 9 days']],
    ['Lunch', null, ['Protein 20 g · 1 day']],
    ['Snack', '150 kcal', ['Calories over 3 days']],
  ]);
  assert.equal(rows[0].label, 'Breakfast. Protein 30 g over 2 days this week, reached your amount. 510 kcal on average, over 9 days it was logged');
  assert.equal(rows[1].label, 'Lunch. Protein 20 g over 1 day this week.');
  assert.deepEqual(mealList(MEALS, [], [], null), []);
});

test('the four old Trials are one, their screen names open it, and search finds it by each old name', () => {
  for (const [id, screen, name] of [
    ['eating-window', 'more-trial-eating-window', 'Eating window'],
    ['meal-slots', 'more-trial-meal-slots', 'Calories by meal slot'],
    ['protein-by-meal', 'more-trial-protein', 'Protein by meal'],
    ['meals-around-training', 'more-trial-meals-around-training', 'Meals around training'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-meal-timing');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-meal-timing');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'meals-and-timing'), name);
  }
});

test('calories go to the slot with their id, never to another of the same name (#5056)', () => {
  const meals = [meal('new', 'Snack', 1), meal('l', 'Midday', 2)];
  const eaten = slotRows([
    { slotId: 'old', name: 'Snack', avgKcal: 150, days: 3 },
    { slotId: 'l', name: 'Lunch', avgKcal: 600, days: 8 },
  ]);
  const rows = mealList(meals, [], eaten, null);
  // The renamed slot is one row under its name now; the old slot's calories are not the new slot's.
  assert.deepEqual(rows.map((row) => [row.name, row.kcal]), [['Midday', eaten[1].text.split(' · ')[0]], ['Snack', eaten[0].text.split(' · ')[0]]]);
  assert.deepEqual(rows.map((row) => row.key), ['l', `calories:${eaten[0].key}`]);
  assert.equal(rows[0].label, `Midday. ${eaten[1].spoken.slice('Lunch. '.length)}`);
  assert.equal(nutrientDaysSpec.schema.shape.slots.element.parse({ slotId: 'l', name: 'Lunch', avgKcal: 1, days: 1 }).slotId, 'l');
});

const dom = await loadDom([
  { from: src('screens/MealsAndTimingTrialScreen.tsx'), to: stubs, specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../components/TrialOff', '../data/useTrialResource'] },
  { from: src('components/MealSlotsTab.tsx'), to: here('./trials-meals-stubs-4612.ts'), specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/protein-reads', '../data/useProteinThreshold', '../data/useTrialResource', './InlineRetry', './SpokenRow', './SaveFailedNote', './StartAgain'] },
  { from: src('components/MealDayTab.tsx'), to: here('./trials-meals-stubs-4612.ts'), specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrialResource', './EatingWindowStrip', './ReadFailedCard'] },
  { from: src('components/MealTrainingTab.tsx'), to: here('./trials-meals-stubs-4612.ts'), specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrialResource', './ReadFailedCard'] },
  { from: src('components/GroupCard.tsx'), to: stubs, specifiers: SHARED },
  { from: src('components/FigureRow.tsx'), to: stubs, specifiers: SHARED },
]);
const { phone } = await import('./fixtures/trials-meals-stubs-4612.ts');
const { MealsAndTimingTrialScreen } = await import('../src/features/trials/screens/MealsAndTimingTrialScreen.tsx');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label') ?? '');
const put = (spec: { path: string; query?: Record<string, unknown> }, data: unknown) => reads.set(keyOf(spec), { data });
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(MealsAndTimingTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 12, 0, 0) });
  reads.clear();
  asked.clear();
  Object.assign(gate, { current: 'on', retries: 0 });
  phone.mealTypes = MEALS;
  phone.readingDays = [];
  phone.grams = null;
  phone.days = Array.from({ length: 7 }, (_, i) => (i === 6 ? WEEK[1] : i === 5 ? WEEK[0] : { date: `2026-12-${11 + i}`, logs: [] }));
  put(nutrientDaysSpec, { from: '2026-11-17', to: '2026-12-16', days: [], slots: SLOTS });
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('only the open tab reads, and switching back and forth never doubles a row', async () => {
  await render();
  assert.deepEqual([...asked], [nutrientDaysSpec.path]);
  const first = stops();
  assert.ok(first.some((label) => label.startsWith('Breakfast. Protein 30 g')), first.join(' | '));
  asked.clear();
  await dom.click('The day');
  assert.ok(asked.has(eatingWindowSpec.path));
  assert.ok(!asked.has(mealSessionsSpec.path) && !asked.has(nutrientDaysSpec.path), [...asked].join());
  asked.clear();
  await dom.click('Training');
  assert.ok(asked.has(mealSessionsSpec.path));
  assert.ok(!asked.has(eatingWindowSpec.path), [...asked].join());
  for (let i = 0; i < 3; i += 1) {
    for (const tab of ['Meals', 'The day', 'Training', 'Meals']) await dom.click(tab);
    assert.deepEqual(stops(), first);
  }
});

test('Trial switches that cannot be read show the failed card with its retry, not a skeleton', async () => {
  gate.current = 'failed';
  await render();
  assert.match(text(), /Couldn’t load your meals/);
  assert.equal(doc().querySelector('[data-ui="Skeleton"]'), null);
  await dom.click('Retry');
  assert.equal(gate.retries, 1);
  assert.deepEqual([...asked], []);
});

test('a failed calories read keeps the protein, and unread meals keep the calories: neither shows as none or zero', async () => {
  reads.set(keyOf(nutrientDaysSpec), { error: 'down' });
  await render();
  assert.match(text(), /Couldn’t load your calories\./);
  assert.ok(stops().includes('Breakfast. Protein 30 g over 2 days this week.'), stops().join(' | '));
  put(nutrientDaysSpec, { from: '2026-11-17', to: '2026-12-16', days: [], slots: SLOTS });
  phone.mealTypes = null;
  await render();
  assert.match(text(), /Couldn’t load your meals, so protein is missing\./);
  assert.ok(stops().some((label) => label === 'Breakfast. 510 kcal on average, over 9 days it was logged'), stops().join(' | '));
  assert.doesNotMatch(text(), /\b0 g\b|\b0 kcal\b|No food logged/);
});

const unread = () => weekDates('2026-12-17').map((date) => ({ date, logs: null }));

test('while the seven days are still being read, no line says there are no meals or that they could not be read', async () => {
  phone.days = unread();
  phone.readingDays = phone.days.map((day) => day.date);
  await render();
  assert.match(text(), /Protein is still loading\./);
  assert.doesNotMatch(text(), /No meals logged|Couldn’t load your meals|could not be read|No food logged/);
  // Some days in, the rest still on the way: none of those is called unread, today included.
  phone.days = unread().map((day, i) => (i === 0 ? { ...day, logs: [{ mealTypeId: 'b', proteinG: 40 }] } : day)) as never;
  phone.readingDays = phone.days.slice(1).map((day) => day.date);
  await render();
  assert.match(text(), /Protein is still loading\./);
  assert.match(text(), /Today is still loading\./);
  assert.doesNotMatch(text(), /No meals logged|could not be read/);
});

test('with an amount set, a today that is loading, unread or empty never adds that there are no meals', async () => {
  phone.grams = 30;
  const week = phone.days;
  const today = (logs: never[] | null) => week.map((day, i) => (i === 6 ? { ...day, logs } : day));
  phone.days = today(null);
  phone.readingDays = ['2026-12-17'];
  await render();
  assert.match(text(), /Today is still loading\./);
  assert.doesNotMatch(text(), /No meals logged/);
  phone.readingDays = [];
  await render();
  assert.match(text(), /Today could not be read\./);
  assert.doesNotMatch(text(), /No meals logged/);
  phone.days = today([]);
  await render();
  assert.match(text(), /Nothing logged today yet\./);
  assert.doesNotMatch(text(), /No meals logged/);
  phone.days = week;
  await render();
  assert.match(text(), /meals? reached 30 g/);
});

test('a week with nothing logged says so in words, once it has been read', async () => {
  phone.days = weekDates('2026-12-17').map((date) => ({ date, logs: [] }));
  await render();
  assert.match(text(), /No meals logged in the last 7 days/);
  assert.doesNotMatch(text(), /No meals logged\. this week|Nothing logged today/);
});

test('a day is still being read until it is held or has failed', () => {
  const dates = weekDates('2026-12-17');
  const state = { ...emptyNutrition, ready: true, loaded: [`logs:${dates[0]}`], loading: [`logs:${dates[2]}`], errors: { [`logs:${dates[1]}`]: 'down', [`logs:${dates[2]}`]: 'down' } };
  const reads = proteinReadsFrom(state, dates);
  assert.deepEqual(reads.readingDays, dates.slice(2));
  assert.equal(reads.readingMeals, false);
  assert.equal(proteinReadsFrom({ ...state, loading: ['mealTypes'] }, dates).readingMeals, true);
});

test('a nutrition store that could not be opened is a failure with a retry, not loading', () => {
  const dates = weekDates('2026-12-17');
  const failed = proteinReadsFrom({ ...emptyNutrition, ready: false, error: 'down' }, dates);
  assert.deepEqual([failed.readingDays, failed.readingMeals, failed.opening], [[], false, false]);
  // Still being opened is loading, as before.
  const opening = proteinReadsFrom(emptyNutrition, dates);
  assert.deepEqual([opening.readingDays, opening.readingMeals, opening.opening], [dates, true, true]);
});

test('two slots with one name stay two rows, each with its own figures', () => {
  const twice = [meal('s1', 'Snack', 1), meal('s2', 'Snack', 2)];
  const days = [{ date: '2026-12-17', logs: [{ mealTypeId: 's1', proteinG: 10 }, { mealTypeId: 's2', proteinG: 40 }] }];
  const view = proteinView(twice, days, '2026-12-17', null);
  const eaten = slotRows([{ name: 'Snack', avgKcal: 100, days: 2 }, { name: 'Snack', avgKcal: 700, days: 3 }]);
  const rows = mealList(twice, view.week, eaten, null);
  assert.deepEqual(rows.map((row) => [row.kcal, row.lines[0]]), [['100 kcal', 'Protein 10 g · 1 day'], ['700 kcal', 'Protein 40 g · 1 day']]);
  assert.equal(new Set(rows.map((row) => row.key)).size, 2);
  // Only the second was logged: the one calories row is its row, not the empty slot's.
  const second = proteinView(twice, [{ date: '2026-12-17', logs: [{ mealTypeId: 's2', proteinG: 40 }] }], '2026-12-17', null);
  assert.deepEqual(mealList(twice, second.week, slotRows([{ name: 'Snack', avgKcal: 700, days: 3 }]), null).map((row) => [row.key, row.kcal, row.lines.length]), [['s2', '700 kcal', 2]]);
});

test('a tab tap keeps the page, the tab control and a half-typed amount', async () => {
  await render();
  const page = () => doc().querySelector('main');
  const control = () => [...doc().querySelectorAll('button')].find((button) => button.textContent === 'Training');
  const [first, button] = [page(), control()];
  const input = () => doc().querySelector('input')!;
  const window = doc().defaultView!;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  await dom.act(async () => {
    setter.call(input(), '4');
    input().dispatchEvent(new window.Event('input', { bubbles: true }));
  });
  for (const tab of ['Training', 'The day', 'Meals']) {
    await dom.click(tab);
    assert.ok(page() === first, `${tab} drew a new page`);
    assert.ok(control() === button, `${tab} drew a new tab control`);
  }
  assert.equal(input().value, '4');
});

test('the footer under the meals says which figures each window covers', () => {
  assert.match(MEAL_SLOTS_BASIS, /^Calories cover the last 30 days up to yesterday; protein covers today and the last 7 days\./);
});
