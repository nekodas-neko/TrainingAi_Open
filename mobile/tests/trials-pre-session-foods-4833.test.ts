import assert from 'node:assert/strict';
import { beforeEach, after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-group-d-stubs.ts';
import { foodLine, preSessionFoodsSpec, preSessionNotes, preSessionTitle } from '../src/features/trials/data/pre-session-foods.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

const stubs = here('./trials-group-d-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const UI = '../../../shared/ui';
const dom = await loadDom([
  {
    from: src('screens/PreSessionFoodsTrialScreen.tsx'),
    to: stubs,
    specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/GroupCard', '../components/TrialOff'],
  },
]);
const { PreSessionFoodsTrialScreen } = await import('../src/features/trials/screens/PreSessionFoodsTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(10));
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(PreSessionFoodsTrialScreen, { onBack: () => {} })));
  await settle();
};
const SESSION = '11111111-1111-4111-8111-111111111111';
const catalog = (over: Record<string, unknown> = {}) => ({
  recommendation: { sessionId: SESSION, isRestDay: false, reason: '' },
  program: { id: 'p', name: 'Test program', phaseMode: 'manual', sessions: [{ id: SESSION, name: 'Upper B', exercises: [] }, { id: 'other', name: 'Lower A', exercises: [] }] },
  ...over,
});
const answer = (over: Record<string, unknown> = {}) => ({
  workouts: 5,
  withFood: 4,
  nothing: 1,
  unknown: 0,
  backfilledLogs: 0,
  foods: [
    { name: 'Test banana', brand: null, workouts: 4, minutesBefore: 85, proteinG: 1.3, carbsG: 27 },
    { name: 'Test yogurt', brand: 'Test dairy', workouts: 3, minutesBefore: 110, proteinG: 20, carbsG: 9 },
  ],
  ...over,
});

beforeEach(() => reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a full history: the next session’s foods, most often first, each with its own label for TalkBack', async () => {
  control.catalog = catalog();
  control.reads['/api/trials/pre-session-foods'] = { data: answer() };
  await render();
  assert.match(text(), /Before Upper B \(last 5\)/);
  const cards = [...doc().querySelectorAll('[data-ui=GroupCard]')];
  assert.equal(cards.length, 2);
  assert.match(cards[0].textContent!, /Test banana/);
  assert.match(cards[0].textContent!, /Eaten before 4 of 5 workouts/);
  assert.match(cards[0].textContent!, /About 85 min before the start/);
  assert.match(cards[0].textContent!, /27 g carbohydrate · 1\.3 g protein/);
  assert.equal(cards[0].getAttribute('aria-label'), 'Food 1 of 2. Test banana. Eaten before 4 of 5 workouts. About 85 min before the start. 27 g of carbohydrate and 1.3 g of protein in the portion eaten.');
  assert.match(cards[1].textContent!, /Test yogurt \(Test dairy\)/);
  assert.match(text(), /Nothing logged: 1 of 5\./);
  assert.match(text(), /not what you should/);
  assert.deepEqual(control.asked.map((a) => [a.path, a.query?.sessionId]), [['/api/trials/pre-session-foods', SESSION]], 'it asks for the next session’s id, once');
});

test('a short history says how many workouts it rests on', async () => {
  control.catalog = catalog();
  control.reads['/api/trials/pre-session-foods'] = { data: answer({ workouts: 2, withFood: 2, nothing: 0, foods: [{ name: 'Test banana', brand: null, workouts: 2, minutesBefore: 90, proteinG: 1.3, carbsG: 27 }] }) };
  await render();
  assert.match(text(), /Before Upper B \(last 2\)/);
  assert.match(text(), /Eaten before 2 of 2 workouts/);
  assert.doesNotMatch(text(), /Nothing logged/);
});

test('an empty history: no finished workout of this session reads as such, not as a failure', async () => {
  control.catalog = catalog();
  control.reads['/api/trials/pre-session-foods'] = { data: answer({ workouts: 0, withFood: 0, nothing: 0, foods: [] }) };
  await render();
  assert.match(text(), /No finished workout yet/);
  assert.match(text(), /Once you finish a workout of Upper B/);
  assert.equal(doc().querySelector('[data-error=true]'), null);
});

test('workouts with nothing logged, or only a meal added after the day, say so and the meals are counted', async () => {
  control.catalog = catalog();
  control.reads['/api/trials/pre-session-foods'] = { data: answer({ withFood: 0, nothing: 3, unknown: 2, backfilledLogs: 2, foods: [] }) };
  await render();
  assert.match(text(), /Nothing logged: 3 of 5\./);
  assert.match(text(), /Time unknown: 2 of 5/);
  assert.match(text(), /2 meals left out: added after the day/);
  assert.equal(doc().querySelectorAll('[data-ui=GroupCard]').length, 0);
});

test('a failed read shows the shared failed-read card with Retry, never an empty list, and Retry asks again', async () => {
  control.catalog = catalog();
  control.reads['/api/trials/pre-session-foods'] = { data: null, loading: false, error: 'Network request failed' };
  await render();
  assert.match(text(), /Couldn’t load your foods/);
  assert.equal(doc().querySelector('[data-error=true]') !== null, true);
  assert.doesNotMatch(text(), /No finished workout yet/);
  await dom.click('Retry');
  assert.equal(control.refreshed, 1);
});

test('off: it shows the off card and asks for nothing', async () => {
  control.gate = 'off';
  control.catalog = catalog();
  control.reads['/api/trials/pre-session-foods'] = { data: answer() };
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.every((a) => a.gate === 'off'), 'every read went through the gate');
});

test('a rest day, no program, or a catalog not read yet asks for nothing', async () => {
  control.catalog = catalog({ recommendation: { sessionId: SESSION, isRestDay: true, reason: '' } });
  await render();
  assert.match(text(), /No session planned/);
  control.catalog = catalog({ program: null });
  await render();
  assert.match(text(), /No session planned/);
  control.catalog = null;
  await render();
  assert.equal(doc().querySelector('[data-ui=Skeleton]') !== null, true, 'the catalog is still being read');
  assert.equal(control.asked.length, 0, 'no request without a session to ask about');
});

test('the Trial is in the hub, opens its own screen and owns no saved view', () => {
  const trial = trialById('pre-session-foods');
  assert.equal(trial?.screen, 'more-trial-pre-session-foods');
  assert.deepEqual(TRIAL_VIEWS['pre-session-foods'](), []);
  const spec = preSessionFoodsSpec(SESSION);
  assert.equal(spec.cache(), false, 'held in memory, never saved');
  assert.deepEqual(spec.query, { sessionId: SESSION });
});

test('the words: a portion under 10 g keeps its decimal, a whole one does not; the notes name each count', () => {
  const line = foodLine({ name: 'Test oats', brand: null, workouts: 1, minutesBefore: 125, proteinG: 4.5, carbsG: 30 }, 1, 0);
  assert.deepEqual(line.lines, ['Eaten before 1 of 1 workout', 'About 125 min before the start', '30 g carbohydrate · 4.5 g protein']);
  assert.equal(foodLine({ name: 'Test oats', brand: null, workouts: 2, minutesBefore: 125, proteinG: 4.5, carbsG: 30 }, 5, 0).lines[0], 'Eaten before 2 of 5 workouts');
  assert.equal(preSessionTitle('Upper B', 3), 'Before Upper B (last 3)');
  assert.deepEqual(preSessionNotes({ workouts: 5, withFood: 5, nothing: 0, unknown: 0, backfilledLogs: 0, foods: [] }), []);
});
