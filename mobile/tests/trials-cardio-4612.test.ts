import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, gate, keyOf, phone, reads, rereads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { otherCardio, otherCardioSpec, typeBars } from '../src/features/trials/data/other-cardio.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState, parseTrialState } from '../src/features/trials/data/trial-state.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612: Other cardio by type and Shoe mileage are one screen. Made-up activities and shoes; the clock is held at
// local midday of the fixture day.
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const dom = await loadDom([
  {
    from: src('screens/CardioTrialScreen.tsx'),
    to: stubs,
    specifiers: [
      ...SHARED,
      '../../workouts/WorkoutProvider',
      '../data/useTrials',
      '../data/useTrialResource',
      '../data/useTrialStored',
      '../components/TrialOff',
      '../components/SaveFailedNote',
      '../components/StoredFailedCard',
    ],
  },
  { from: src('components/GroupCard.tsx'), to: stubs, specifiers: SHARED },
]);
const { CardioTrialScreen } = await import('../src/features/trials/screens/CardioTrialScreen.tsx');

const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const labels = () => [...doc().querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label')!);
const cards = () => doc().querySelectorAll('[data-kind=card]').length;
const bars = () => [...doc().querySelectorAll('[data-bar]')].map((el) => el.textContent);
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(CardioTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const log = (date: string, activityType: string, durationMin: number | null = null, distanceKm: number | null = null) => ({ date, activityType, durationMin, distanceKm });
const LOGS = [
  log('2026-12-15', 'walk', 40, 3.2),
  log('2026-12-16', 'walk', 50, 4),
  log('2026-12-09', 'yoga', 30),
  log('2026-12-16', 'run', 30, 5),
];
const SHOES = [{ date: '2026-11-15', name: 'Road shoes' }];
const put = (activityLogs: unknown[]) => reads.set(keyOf(otherCardioSpec), { data: { activityLogs } });
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 12, 0, 0) });
  reads.clear();
  asked.clear();
  gate.current = 'on';
  gate.retries = 0;
  rereads.count = 0;
  phone.stored = SHOES;
});
afterEach(() => {
  mock.timers.reset();
  phone.stored = null;
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the two old Trials are one, their screen names open it, and search finds it by each old name', () => {
  for (const [id, screen, name] of [
    ['other-cardio', 'more-trial-other-cardio', 'Other cardio by type'],
    ['shoe-mileage', 'more-trial-shoe-mileage', 'Shoe mileage'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-cardio');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-cardio');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'cardio'), name);
  }
  assert.deepEqual(TRIAL_VIEWS.cardio(), [{ path: otherCardioSpec.path, query: otherCardioSpec.query }]);
  assert.match(switchOffNoteFor('cardio'), /shoe names and start dates/);
});

test('what the hub kept about the two carries over, from a record as an old install stored it', () => {
  const record = (on: boolean, note: string, lastOpened: string | null) => ({ on, lastOpened, verdict: null, note });
  const state = parseTrialState(
    JSON.stringify({ 'other-cardio': record(false, 'handy', '2026-12-10'), 'shoe-mileage': record(true, '', '2026-12-14') }),
  );
  assert.equal(state.cardio.on, true);
  assert.equal(state.cardio.lastOpened, '2026-12-14');
  assert.equal(state.cardio.note, 'Other cardio by type: handy');
});

test('a chip for each kind logged, its 8 weeks as bars, then the shoes; one read serves both', async () => {
  put(LOGS);
  await render();
  const chips = [...doc().querySelectorAll('button')].map((b) => b.textContent).filter((t) => t === 'Walk' || t === 'Yoga' || t === 'Run');
  assert.deepEqual(chips, ['Walk', 'Yoga'], 'a run is not other cardio, and a kind never logged has no chip');
  assert.equal(bars().length, 8);
  assert.equal(bars().at(-1), 'Week of 14 Dec: 7.2');
  assert.ok(labels().includes('Road shoes. Since 15 Nov. 5.00 km in 1 run'), labels().join(' | '));
  assert.ok(labels().some((l) => l.startsWith('Last 12 weeks. Walk: 2 sessions, 1h 30m, 7.20 km.')));
  assert.deepEqual([...asked], ['/api/activity-logs']);
});

test('switching every chip back and forth, and the weeks open and shut, never gains or loses a card', async () => {
  put(LOGS);
  await render();
  const closed = cards();
  for (const chip of ['Yoga', 'Walk', 'Yoga', 'Yoga', 'Walk']) {
    await dom.click(chip);
    assert.equal(cards(), closed, chip);
    assert.equal(bars().length, 8);
  }
  await dom.click('Yoga');
  assert.equal(bars().at(-2), 'Week of 7 Dec: 30', 'a kind with no distance is drawn in minutes');
  await dom.click('Show all 12 weeks');
  assert.equal(cards(), closed + 12);
  await dom.click('Walk');
  assert.equal(cards(), closed + 12);
  await dom.click('Hide the weeks');
  assert.equal(cards(), closed);
});

test('bars show distance, else time, else sessions', () => {
  const result = otherCardio([...LOGS, log('2026-12-16', 'swim')], '2026-12-17');
  assert.equal(typeBars(result, 'Walk').unit, 'km');
  assert.equal(typeBars(result, 'Yoga').unit, 'min');
  assert.equal(typeBars(result, 'Swim').unit, 'sessions');
  assert.equal(typeBars(result, 'Swim').weeks.at(-1)!.value, 1);
});

test('with no walk or ride logged the shoes are still there', async () => {
  put([log('2026-12-16', 'run', 30, 5)]);
  await render();
  assert.match(text(), /No other cardio in the last 12 weeks/);
  assert.equal(bars().length, 0);
  assert.ok(labels().includes('Road shoes. Since 15 Nov. 5.00 km in 1 run'));
  assert.match(text(), /Add a shoe/);
});

test('a failed or unfinished read keeps the shoes and claims no distance and no "none"', async () => {
  reads.set(keyOf(otherCardioSpec), { data: null, error: 'down' });
  await render();
  assert.ok(labels().includes('Road shoes. Since 15 Nov. The distance could not be loaded.'), labels().join(' | '));
  assert.doesNotMatch(text(), /No other cardio|No runs since|0\.00 km/);
  reads.set(keyOf(otherCardioSpec), { data: null, loading: true });
  await render();
  assert.ok(labels().includes('Road shoes. Since 15 Nov. The distance is loading.'));
  assert.doesNotMatch(text(), /No other cardio|No runs since/);
});

test('switched off: nothing is read, and the kept shoes can still be deleted', async () => {
  put(LOGS);
  (gate as { current: string }).current = 'off';
  await render();
  assert.match(text(), /^off/);
  assert.match(text(), /Delete my shoes/);
  assert.equal(bars().length, 0);
  assert.equal(asked.size, 0);
});

test('Retry when the Trial switches could not be read asks for the switches, not the data', async () => {
  gate.current = 'failed';
  await render();
  await dom.click('Retry');
  assert.equal(gate.retries, 1);
  assert.equal(rereads.count, 0);
});
