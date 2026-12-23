import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, keyOf, phone, reads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { sleepSpec } from '../src/features/health/data/models.ts';
import { bedtimePlan, sleepMedians } from '../src/features/trials/data/bedtime-plan.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { regularity, regularityNights, spreadTile, spreadText } from '../src/features/trials/data/sleep-regularity.ts';
import { stripView } from '../src/features/trials/data/sleep-strip.ts';
import { defaultTrialState, parseTrialState } from '../src/features/trials/data/trial-state.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 2: Sleep regularity, Sleep strip and Bedtime for tomorrow are one screen. Made-up nights; the clock is
// held at local midday of the fixture day.
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const dom = await loadDom([
  {
    from: src('screens/BedAndWakeTrialScreen.tsx'),
    to: stubs,
    specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../data/useTrialStored', '../components/TrialOff', '../components/SaveFailedNote', '../components/StoredFailedCard'],
  },
  { from: src('components/SleepStripRow.tsx'), to: stubs, specifiers: SHARED },
]);
const { BedAndWakeTrialScreen } = await import('../src/features/trials/screens/BedAndWakeTrialScreen.tsx');

const TODAY = '2026-12-17';
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const labels = () => [...doc().querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label')!);
const nightStops = () => labels().filter((label) => label.includes('fell asleep '));
const tiles = () => [...doc().querySelectorAll('[data-kind=tile]')].map((tile) => [...tile.querySelectorAll('p')].map((p) => p.textContent));
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(BedAndWakeTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const nights = (count: number) =>
  Array.from({ length: count }, (_, i) => {
    const date = shiftDateStr(TODAY, -i);
    const bed = 10 + (i % 3) * 20;
    return { date, durationHours: 7 + (i % 3) * 0.3, onsetLatencySec: 600 + (i % 2) * 120, sleepStart: `${shiftDateStr(date, -1)}T23:${bed}:00.000Z`, sleepEnd: `${date}T0${6 + (i % 2)}:50:00.000Z` };
  });
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 12, 0, 0) });
  reads.clear();
  asked.clear();
  phone.stored = { wake: '07:00' };
  phone.unread = false;
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the three old Trials are one, their screen names open it, and search finds it by each old name', () => {
  for (const [id, screen, name] of [
    ['sleep-regularity', 'more-trial-sleep-regularity', 'Sleep regularity'],
    ['sleep-strip', 'more-trial-sleep-strip', 'Sleep strip'],
    ['bedtime-plan', 'more-trial-bedtime', 'Bedtime for tomorrow'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-bed-wake');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-bed-wake');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'bed-and-wake'), name);
  }
});

test('what the hub kept about the three carries over: on if any was, and each note under its old name', () => {
  const record = (on: boolean, note: string) => ({ on, lastOpened: on ? '2026-12-14' : null, verdict: null, note });
  const state = parseTrialState(JSON.stringify({ 'sleep-strip': record(true, 'wider bars'), 'bedtime-plan': record(false, 'handy') }));
  assert.equal(state['bed-and-wake'].on, true);
  assert.equal(state['bed-and-wake'].lastOpened, '2026-12-14');
  assert.equal(state['bed-and-wake'].note, 'Sleep strip: wider bars\nBedtime for tomorrow: handy');
});

test('one read of the nights gives the bedtime, both spreads and the usual hours the old screens gave', async () => {
  const rows = nights(28);
  reads.set(keyOf(sleepSpec(TODAY)), { data: rows });
  await render();
  const medians = sleepMedians(rows, TODAY);
  const plan = bedtimePlan('07:00', medians, TODAY, 'UTC')!;
  const view = regularity(regularityNights(rows, TODAY), 'UTC');
  assert.ok(text().includes(plan.lightsOutText));
  assert.ok(labels().includes(`Bedtime for tomorrow: ${plan.label}`));
  assert.deepEqual(tiles(), [
    ['Bedtime', spreadTile(view.bedSpread!)],
    ['Wake', spreadTile(view.wakeSpread!)],
    ['Usual hours', `${plan.hoursShown.toFixed(1)} h`],
  ]);
  assert.deepEqual([...asked], [sleepSpec(TODAY).path]);
});

test('a tile rounds a spread the way the old sentence did', () => {
  assert.equal(spreadTile(2), 'under 5 min');
  assert.equal(spreadTile(28), '±30 min');
  assert.equal(spreadText(28), 'about 30 minutes');
  assert.equal(spreadTile(75), '±75 min');
  assert.equal(spreadTile(95), '±1 h 35 min');
});

test('tapping the bedtime opens the wake time and the working', async () => {
  const rows = nights(28);
  reads.set(keyOf(sleepSpec(TODAY)), { data: rows });
  await render();
  assert.doesNotMatch(text(), /Counted back from your wake time/);
  await dom.act(async () => (doc().querySelector('button[aria-expanded="false"]') as HTMLButtonElement).click());
  assert.ok(text().includes(bedtimePlan('07:00', sleepMedians(rows, TODAY), TODAY, 'UTC')!.line));
});

test('the strip shows 7 nights, opens to all 4 weeks and back, one stop a night, never doubled', async () => {
  const rows = nights(28);
  reads.set(keyOf(sleepSpec(TODAY)), { data: rows });
  await render();
  assert.equal(nightStops().length, 7);
  for (let i = 0; i < 3; i += 1) {
    await dom.click('Show all 4 weeks');
    assert.equal(nightStops().length, 28);
    assert.deepEqual(nightStops(), stripView(rows, TODAY, 'UTC').bars.map((bar) => bar.label));
    await dom.click('Show 7 nights');
    assert.equal(nightStops().length, 7);
  }
});

test('too little data says so in its own part and leaves the rest', async () => {
  reads.set(keyOf(sleepSpec(TODAY)), { data: nights(2) });
  await render();
  assert.match(text(), /Not enough nights yet: 2 of at least 3 in the last 28\./);
  assert.match(text(), /Not enough nights yet: 2 of at least 7/);
  assert.match(text(), /The nights/);
  assert.deepEqual(tiles().map((tile) => tile[1]), ['', '', '']);
  reads.set(keyOf(sleepSpec(TODAY)), { data: [] });
  await render();
  assert.match(text(), /No nights in the last 28 days/);
  assert.match(text(), /No nights in the last 14 days/);
});

test('a failed or unfinished read is never shown as no nights', async () => {
  reads.set(keyOf(sleepSpec(TODAY)), { error: 'down' });
  await render();
  assert.match(text(), /Couldn’t load your sleep/);
  assert.doesNotMatch(text(), /No nights|Not enough/);
  reads.set(keyOf(sleepSpec(TODAY)), { loading: true });
  await render();
  assert.ok(doc().querySelector('[data-ui=Skeleton]'));
  assert.doesNotMatch(text(), /No nights|Not enough/);
});

test('each tile says how many nights it covers, since two cover fewer than the screen’s subtitle', async () => {
  reads.set(keyOf(sleepSpec(TODAY)), { data: nights(20) });
  await render();
  assert.deepEqual(
    [...doc().querySelectorAll('[data-kind=tile]')].map((tile) => tile.getAttribute('data-caption')),
    ['over 14 nights', 'over 14 nights', 'over 30 nights'],
  );
});

test('a wake time still being read is not asked for', async () => {
  reads.set(keyOf(sleepSpec(TODAY)), { data: nights(20) });
  phone.unread = true;
  await render();
  assert.ok(labels().some((label) => label.includes('Reading your saved wake time')), labels().join(' | '));
  assert.ok(!labels().some((label) => label.includes('Type a wake time')));
});

test('the 4-week view says how many nights it draws and that each can be heard', async () => {
  reads.set(keyOf(sleepSpec(TODAY)), { data: nights(20) });
  await render();
  assert.doesNotMatch(text(), /newest first/);
  await dom.click('Show all 4 weeks');
  assert.match(text(), /20 nights, newest first\. Tap a night to hear it\./);
});
