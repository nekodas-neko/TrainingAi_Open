import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { asked, keyOf, reads } from './fixtures/trials-cards-stubs.ts';
import { initialNavigation, push } from '../src/app/navigation/stack.ts';
import { sleepSpec } from '../src/features/health/data/models.ts';
import { groupRow, hoursByDate } from '../src/features/trials/data/affects-night.ts';
import { behaviourDaysSpec } from '../src/features/trials/data/behaviour-trial.ts';
import { hubItems } from '../src/features/trials/data/hub-list.ts';
import { gapLines, lastMeal, mealSleepSpec } from '../src/features/trials/data/last-meal.ts';
import { lateSessions, sessionGapLines } from '../src/features/trials/data/late-sessions.ts';
import { liftingReadSpec } from '../src/features/trials/data/shared-reads.ts';
import { tagLines, tagView } from '../src/features/trials/data/tagged-mornings.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { WEEK_NIGHTS_QUERY } from '../src/features/trials/data/weekday-weekend.ts';
import { yearRowsSpec } from '../src/features/trials/data/year-rows.ts';
import { joinedScreen, trialById } from '../src/features/trials/registry.ts';

// #4612 group 2: Last meal to bedtime, Late sessions and sleep and Mornings after a tag are one screen. Made-up nights.
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SHARED = ['../../../shared/ui', '../../../shared/theme/ThemeProvider'];
const dom = await loadDom([
  { from: src('screens/AffectsMyNightTrialScreen.tsx'), to: stubs, specifiers: [...SHARED, '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'] },
  { from: src('components/GroupCard.tsx'), to: stubs, specifiers: SHARED },
]);
const { AffectsMyNightTrialScreen } = await import('../src/features/trials/screens/AffectsMyNightTrialScreen.tsx');

const TODAY = '2026-12-17';
const SLEEP = { ...sleepSpec(TODAY), query: { to: TODAY, ...WEEK_NIGHTS_QUERY } };
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label') ?? '');
const cardLabels = () => [...doc().querySelectorAll('[data-kind=card][data-accessible]')].map((el) => el.getAttribute('aria-label')!);
const day = (back: number) => shiftDateStr(TODAY, -back);
const meals = Array.from({ length: 12 }, (_, i) => ({
  date: day(i),
  sleepStart: `${day(i + 1)}T23:00:00.000Z`,
  lastMealAt: `${day(i + 1)}T${i < 6 ? '22' : '18'}:00:00.000Z`,
  onsetLatencySec: 600,
  lowestHeartRate: 50,
  averageHrvMs: 60,
}));
const nights = Array.from({ length: 24 }, (_, i) => ({ date: day(i), durationHours: i < 6 ? 6.5 : 7.5, sleepStart: `${day(i + 1)}T23:00:00.000Z`, onsetLatencySec: 600 }));
const days = Array.from({ length: 24 }, (_, i) => ({ date: day(i), illnessContext: i < 9 ? 'alcohol' : null, hasMorningCheckin: true, sleepScore: 80 }));
const bodyRows = Array.from({ length: 24 }, (_, i) => ({ date: day(i), restingHeartRate: 55, hrvMs: 60 }));
const put = (spec: { path: string; query?: Record<string, unknown> }, data: unknown) => reads.set(keyOf(spec), { data });
const fill = () => {
  put(mealSleepSpec, { nights: meals });
  put(SLEEP, nights);
  put(liftingReadSpec, { sessions: [] });
  put(behaviourDaysSpec, { days });
  put(yearRowsSpec(TODAY), { measuredOverview: bodyRows });
};
const render = async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(AffectsMyNightTrialScreen, { onBack: () => {} })));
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

test('the three old Trials are one, their screen names open it, and search finds it by each old name', () => {
  for (const [id, screen, name] of [
    ['last-meal', 'more-trial-last-meal', 'Last meal to bedtime'],
    ['late-sessions', 'more-trial-late-sessions', 'Late sessions and sleep'],
    ['tagged-mornings', 'more-trial-tagged-mornings', 'Mornings after a tag'],
  ]) {
    assert.equal(trialById(id), null, id);
    assert.equal(joinedScreen(screen), 'more-trial-affects-night');
    assert.equal(push(initialNavigation, { screen } as never).stack.at(-1)!.screen, 'more-trial-affects-night');
    const found = hubItems({ state: defaultTrialState(), open: [], query: name, onOnly: false, isNew: () => false });
    assert.ok(found.some((item) => item.kind === 'trial' && item.trial.id === 'affects-my-night'), name);
  }
});

test('adding sleep hours to the meal groups leaves the old figures as they were', () => {
  const before = lastMeal(meals, TODAY);
  const after = lastMeal(meals, TODAY, hoursByDate(nights));
  assert.deepEqual(after.groups.map((g) => gapLines(g)), before.groups.map((g) => gapLines(g)));
  assert.equal(after.groups[0].metrics.sleep.mean, 6.5);
  assert.equal(groupRow('under2', 'Under', after.groups[0], after.groups[0].metrics.sleep, true).value, '6 h 30 min');
  assert.equal(groupRow('under2', 'Under', after.groups[0], after.groups[0].metrics.sleep, false).value, null);
});

test('one row a group, the other figures as the old screens said them, and only the open tab is read', async () => {
  fill();
  await render();
  assert.ok(stops().includes('Last meal under 2 h before bed, 6 nights, sleep 6 h 30 min.'), stops().join(' | '));
  assert.deepEqual([...asked].sort(), [mealSleepSpec.path, SLEEP.path].sort());
  await dom.click('Other figures');
  assert.deepEqual(cardLabels(), lastMeal(meals, TODAY).groups.map((g) => gapLines(g).label));

  asked.clear();
  await dom.click('Late session');
  assert.deepEqual([...asked].sort(), [SLEEP.path, liftingReadSpec.path].sort());
  assert.deepEqual(cardLabels(), lateSessions([], nights, TODAY, 'UTC').groups.map((g) => sessionGapLines(g).label));

  asked.clear();
  await dom.click('A tag');
  assert.deepEqual([...asked].sort(), [SLEEP.path, behaviourDaysSpec.path, yearRowsSpec(TODAY).path].sort());
  assert.deepEqual(cardLabels(), tagView(days as never, bodyRows, nights).comparisons.map((c) => tagLines(c).label));
  await dom.click('Sleep hours');
  assert.ok(stops().includes('After “Alcohol last night”, 9 mornings, sleep 7 h 30 min.') || stops().some((s) => s.startsWith('After “Alcohol last night”, 9 mornings, sleep ')), stops().join(' | '));
  assert.match(text(), /A side needs at least 8 mornings/);
});

test('switching tabs and figures back and forth never doubles a row', async () => {
  fill();
  await render();
  const count = () => stops().length;
  const first = count();
  for (let i = 0; i < 3; i += 1) {
    for (const button of ['Late session', 'A tag', 'Other figures', 'Sleep hours', 'Last meal']) await dom.click(button);
    assert.equal(count(), first);
  }
});

test('a failed read is named in its own tab and never reads as no nights or no mornings', async () => {
  fill();
  reads.set(keyOf(mealSleepSpec), { error: 'down' });
  await render();
  assert.match(text(), /Couldn’t load your nights/);
  assert.doesNotMatch(text(), /Not enough|0 nights/);
  await dom.click('A tag');
  assert.ok(stops().some((s) => s.startsWith('After “Alcohol last night”')));
});

test('without the sleep read the groups stay, with no sleep figure, and say why', async () => {
  fill();
  reads.set(keyOf(SLEEP), { error: 'down' });
  await render();
  assert.match(text(), /Couldn’t load your sleep, so sleep hours are missing\./);
  assert.ok(stops().includes('Last meal under 2 h before bed, 6 nights.'), stops().join(' | '));
  await dom.click('A tag');
  assert.ok(stops().includes('After “Alcohol last night”, 9 mornings.'), stops().join(' | '));
  await dom.click('Other figures');
  assert.doesNotMatch(text(), /Time asleep:/);
  assert.match(text(), /Resting heart rate: tagged median 55 bpm/);
});

test('no tagged mornings says so, and a short group says not enough', async () => {
  fill();
  put(behaviourDaysSpec, { days: days.map((d) => ({ ...d, illnessContext: null })) });
  put(mealSleepSpec, { nights: meals.slice(0, 2) });
  await render();
  assert.match(text(), /Not enough nights yet: 2 of at least 5/);
  await dom.click('A tag');
  assert.match(text(), /No tagged mornings yet/);
});
