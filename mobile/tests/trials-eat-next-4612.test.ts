import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, keyOf, reads, workout } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { energySpec } from '../src/features/health/data/models.ts';
import { gapRows, usualFoodsSpec } from '../src/features/trials/data/food-gap.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { foodLine, preSessionFoodsSpec } from '../src/features/trials/data/pre-session-foods.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 3: Foods for the gap and What I ate before my sessions are one screen. Made-up foods and a made-up session.
const stubs = here('./trials-eat-next-stubs-4612.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];

test('the two old Trials are one, their screen names open it, and search finds it by each old name', () => {
  for (const [id, screen, name] of [
    ['food-gap', 'more-trial-food-gap', 'Foods for the gap'],
    ['pre-session-foods', 'more-trial-pre-session-foods', 'What I ate before my sessions'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-eat-next');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-eat-next');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'eat-next'), name);
  }
});

const dom = await loadDom([
  { from: src('screens/EatNextTrialScreen.tsx'), to: stubs, specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../../nutrition/data/NutritionProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff', '../components/InlineRetry', '../components/ReadFailedCard'] },
  { from: src('components/FigureRow.tsx'), to: stubs, specifiers: SHARED },
]);
const { EatNextTrialScreen } = await import('../src/features/trials/screens/EatNextTrialScreen.tsx');
const { nutrition } = await import('./fixtures/trials-eat-next-stubs-4612.ts');

const TODAY = '2026-12-17';
const SESSION = '11111111-1111-4111-8111-111111111111';
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label') ?? '');
const put = (spec: { path: string; query?: Record<string, unknown> }, data: unknown) => reads.set(keyOf(spec), { data });
const usual = { from: '', to: '', meals: [], foods: [{ name: 'Test yogurt', brand: null, servingSizeG: 100, usualQuantity: 2, usualGrams: 200, usualProteinG: 20, logs: 6 }] };
const before = { workouts: 5, withFood: 4, nothing: 1, unknown: 0, backfilledLogs: 0, foods: [{ name: 'Test banana', brand: null, workouts: 4, minutesBefore: 85, proteinG: 1.3, carbsG: 27 }] };
const session = (restDay = false) => ({ recommendation: { sessionId: SESSION, isRestDay: restDay }, program: { sessions: [{ id: SESSION, name: 'Test session' }] } });
const fill = () => {
  put(usualFoodsSpec, usual);
  put(preSessionFoodsSpec(SESSION), before);
  put(energySpec(TODAY), { date: TODAY });
};
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(EatNextTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 12, 0, 0) });
  reads.clear();
  asked.clear();
  workout.catalog = session();
  Object.assign(nutrition, { eatenG: 112, targetG: 150, held: true, loading: [], errors: {}, unopened: false, retried: 0 });
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('protein to go, the closest foods, then what you eat before the next session, named from the data', async () => {
  fill();
  await render();
  assert.ok(stops().includes('Protein to go today. 38 g to go (112 of 150 g).'), stops().join(' | '));
  assert.ok(text().includes(gapRows(usual as never, 38)[0].text), text());
  assert.match(text(), /Before Test session, you usually eat/);
  assert.ok(stops().includes(`Food 1 of 1. ${foodLine(before.foods[0], 5, 0).label}`));
  assert.match(text(), /Nothing logged: 1 of 5\./);
});

test('with the protein goal met it says so and keeps the rest', async () => {
  fill();
  nutrition.eatenG = 160;
  await render();
  assert.match(text(), /Protein target reached: 160 g of 150 g\./);
  assert.doesNotMatch(text(), /From foods you log/);
  assert.match(text(), /Test banana/);
});

test('one failing read leaves the rest, and no session or no workout says so in a line', async () => {
  fill();
  reads.set(keyOf(preSessionFoodsSpec(SESSION)), { error: 'down' });
  await render();
  assert.match(text(), /Couldn’t load what you ate before it\./);
  assert.match(text(), /Test yogurt/);
  assert.doesNotMatch(text(), /Once you finish a workout/);
  workout.catalog = session(true);
  asked.clear();
  await render();
  assert.match(text(), /No session planned/);
  assert.ok(!asked.has('/api/trials/pre-session-foods'), [...asked].join());
  workout.catalog = session();
  fill();
  put(preSessionFoodsSpec(SESSION), { ...before, workouts: 0, withFood: 0, nothing: 0, foods: [] });
  await render();
  assert.match(text(), /Once you finish a workout of Test session/);
});

test('neither an unread food log nor a missing target is said while its read is still out', async () => {
  fill();
  nutrition.held = false;
  await render();
  assert.match(text(), /Reading today’s food log…/);
  assert.doesNotMatch(text(), /could not be read/);
  nutrition.errors = { [`logs:${TODAY}`]: 'down' };
  await render();
  assert.match(text(), /Today’s food log could not be read\./);

  nutrition.errors = {};
  nutrition.held = true;
  nutrition.targetG = null;
  reads.delete(keyOf(energySpec(TODAY)));
  await render();
  assert.match(text(), /Reading your protein target…/);
  assert.doesNotMatch(text(), /No protein target is set/);
  put(energySpec(TODAY), { date: TODAY });
  nutrition.loading = ['targets'];
  await render();
  assert.match(text(), /Reading your protein target…/);
  nutrition.loading = [];
  nutrition.errors = { targets: 'down' };
  await render();
  assert.match(text(), /No protein target is set/);
});

test('a nutrition store that could not be opened says the log could not be read, with a retry, not loading', async () => {
  fill();
  nutrition.held = false;
  nutrition.unopened = true;
  reads.delete(keyOf(energySpec(TODAY)));
  await render();
  assert.match(text(), /Today’s food log could not be read\./);
  assert.doesNotMatch(text(), /Reading today’s food log/);
  await dom.click('Retry');
  assert.equal(nutrition.retried, 1);
});
