import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, keyOf, reads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { foodRows, foodSourcesSpec } from '../src/features/trials/data/food-sources.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { nutrientDaysSpec } from '../src/features/trials/data/nutrient-days.ts';
import { countedReadSpec } from '../src/features/trials/data/shared-reads.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 3: Where your protein and fibre come from and Other nutrients by day are one screen. Made-up foods.
const stubs = here('./trials-meals-stubs-4612.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];

test('the two old Trials are one, their screen names open it, and search finds it by each old name', () => {
  for (const [id, screen, name] of [
    ['food-sources', 'more-trial-food-sources', 'Where your protein and fibre come from'],
    ['nutrient-days', 'more-trial-nutrient-days', 'Other nutrients by day'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-nutrient-sources');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-nutrient-sources');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'nutrient-sources'), name);
  }
});

const dom = await loadDom([
  { from: src('screens/NutrientSourcesTrialScreen.tsx'), to: stubs, specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/InlineRetry'] },
  { from: src('components/FigureRow.tsx'), to: stubs, specifiers: SHARED },
]);
const { NutrientSourcesTrialScreen } = await import('../src/features/trials/screens/NutrientSourcesTrialScreen.tsx');

const TODAY = '2026-12-17';
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label') ?? '');
const put = (spec: { path: string; query?: Record<string, unknown> }, data: unknown) => reads.set(keyOf(spec), { data });
const oats = { name: 'Test oats', brand: null, grams: 40, sharePct: 50, logs: 3 };
const v = (total: number | null, logsWithValue: number) => ({ total, logsWithValue });
const fill = () => {
  put(foodSourcesSpec, { from: '', to: '', days: 4, protein: { totalG: 80, top: [oats] }, fibre: { totalG: 20, top: [{ ...oats, name: 'Test beans' }], logsWithoutFibre: 2 } });
  put(countedReadSpec(TODAY), [{ date: '2026-12-16', isToday: false, calories: 2000, proteinG: 120, foodLoggingComplete: true }]);
  put(nutrientDaysSpec, { from: '', to: '', slots: [], days: [{ date: '2026-12-16', logs: 3, fibre: v(12, 2), sugar: v(null, 0), sodium: v(800, 3), satFat: v(6, 3) }] });
};
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(NutrientSourcesTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 12, 0, 0) });
  reads.clear();
  asked.clear();
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('each chip reads only its own figures; only protein and fibre rank foods', async () => {
  fill();
  await render();
  assert.deepEqual([...asked].sort(), [countedReadSpec(TODAY).path, foodSourcesSpec.path].sort());
  assert.ok(stops().includes(foodRows('protein', [oats])[0].spoken));
  assert.ok(stops().some((label) => label.endsWith('120 g')), stops().join(' | '));
  const first = stops();
  asked.clear();
  await dom.click('Sugar');
  assert.deepEqual([...asked], [nutrientDaysSpec.path]);
  assert.doesNotMatch(text(), /Top foods|Test oats/);
  assert.ok(stops().some((label) => label.endsWith('not recorded')), stops().join(' | '));
  await dom.click('Fibre');
  assert.ok(stops().some((label) => label.includes('Test beans')));
  assert.match(text(), /2 logs had no fibre value stored/);
  for (let i = 0; i < 3; i += 1) {
    for (const chip of ['Sodium', 'Saturated fat', 'Fibre', 'Protein']) await dom.click(chip);
    assert.deepEqual(stops(), first);
  }
});

test('one failing read leaves the other card, and never reads as none', async () => {
  fill();
  reads.set(keyOf(foodSourcesSpec), { error: 'down' });
  await render();
  assert.match(text(), /Couldn’t load your foods\./);
  assert.ok(stops().some((label) => label.endsWith('120 g')));
  assert.doesNotMatch(text(), /No complete day/);
});

const barLabels = () => [...doc().querySelectorAll('[data-kind=bars] span')].map((bar) => bar.textContent);
const counted = (date: string) => ({ date, isToday: false, calories: 2000, proteinG: 100, foodLoggingComplete: true });

test('bars are named by weekday while the days run on, and by date when they do not', async () => {
  fill();
  put(countedReadSpec(TODAY), ['2026-12-15', '2026-12-16'].map(counted));
  await render();
  assert.deepEqual(barLabels(), ['2026-12-15', '2026-12-16'].map((date) => formatDateDisplay(date, 'weekday-date').split(' ')[0]));
  put(countedReadSpec(TODAY), ['2026-12-07', '2026-12-14'].map(counted));
  await render();
  assert.deepEqual(barLabels(), ['2026-12-07', '2026-12-14'].map((date) => formatDateDisplay(date, 'short')));
  assert.match(text(), /Each day’s protein is the total for that day/);
});
