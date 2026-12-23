import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { shiftDateStr, todayInTz } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { experiment, keyOf, reads } from './fixtures/trials-cards-stubs.ts';
import { bodyOverviewSpec, activityHistorySpec, goalsSpec, profileSpec, sleepSpec } from '../src/features/health/data/models.ts';
import { weeklySpec } from '../src/features/nutrition/data/models.ts';
import { calendarSpec, exerciseHistorySpec, programSpec, recordsSpec } from '../src/features/workouts/data/models.ts';
import { behaviourDaysSpec } from '../src/features/trials/data/behaviour-trial.ts';
import { monthReviewSpec, monthWindow } from '../src/features/trials/data/month-trial.ts';
import { nutritionTargetsSpec } from '../src/features/trials/data/streaks-trial.ts';
import { yearRowsSpec } from '../src/features/trials/data/year-rows.ts';

// #4839 item 3: the cards of the audit's list, rendered. Each card is one accessible element, and its label says every
// figure the card shows, in place of a source-text pattern that only proved the call was written.
const stubs = here('./trials-cards-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const SCREENS = ['MainLifts', 'WeightAndShape', 'TargetsAndStreaks', 'Mornings', 'YourMonth'] as const;
const COMMON = [
  '../../../shared/ui',
  '../../../shared/theme/ThemeProvider',
  '../../workouts/WorkoutProvider',
  '../../workouts/logging/WorkoutJournalProvider',
  '../data/useTrials',
  '../data/useTrialResource',
  '../data/useStrengthSex',
  '../data/useExperiment',
  '../components/TrialOff',
  '../components/ComparisonLines',
  '../components/ExperimentConfirm',
  '../components/SaveFailedNote',
  '../components/StoredFailedCard',
  '../components/InlineRetry',
  '../components/StartAgain',
  '../data/useTrialStored',
  '../components/WeeklyReminderCard',
];
// The parts of the Main lifts screen, which draw from the same UI kit.
const PARTS = ['LiftTarget', 'LiftHistory', 'SexQuestion', 'BigThree', 'SpokenRow', 'MorningHabits', 'MorningTest', 'MorningTags', 'GroupCard', 'WeightTape', 'WeightTrend', 'WeightScale'].map((name) => ({
  from: src(`components/${name}.tsx`),
  to: stubs,
  specifiers: [...COMMON, './StartAgain', './ComparisonLines', './ExperimentConfirm', './SaveFailedNote', './StoredFailedCard', '../../workouts/data/WorkoutDataProvider'],
}));
const dom = await loadDom([
  ...SCREENS.map((name) => ({ from: src(`screens/${name}TrialScreen.tsx`), to: stubs, specifiers: COMMON })),
  ...PARTS,
  { from: src('components/JoinedPage.tsx'), to: stubs, specifiers: ['./TrialOff'] },
]);
const screens = Object.fromEntries(
  await Promise.all(SCREENS.map(async (name) => [name, (await import(`../src/features/trials/screens/${name}TrialScreen.tsx`))[`${name}TrialScreen`]])),
) as Record<(typeof SCREENS)[number], unknown>;

const doc = () => (globalThis as unknown as { document: Document }).document;
const mount = async (screen: unknown) => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(screen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const today = todayInTz('UTC');
const day = (back: number) => shiftDateStr(today, -back);
const put = (spec: { path: string; query?: Record<string, unknown> }, data: unknown) => reads.set(keyOf(spec), { data });
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[.,:]+$/g, '').trim();

/**
 * What TalkBack lands on in each card: a card that is one stop is one item; a card of rows (each row a stop of its own)
 * gives one item per row, and its heading and note are plain text. An item's label must include every line of text in it.
 */
function cards() {
  const out: { label: string; texts: string[]; nested: number; row?: boolean }[] = [];
  const paragraphs = (root: Element) => [...root.querySelectorAll('p')].map((el) => el.textContent ?? '').filter(Boolean);
  for (const card of [...doc().querySelectorAll('[data-kind=card]')]) {
    const stops = card.matches('[data-accessible]') ? [card] : [...card.querySelectorAll('[data-accessible]')];
    if (paragraphs(card).length === 0) continue;
    // The add-a-measurement form is controls, each its own stop.
    if (paragraphs(card)[0] === 'Add a measurement') continue;
    if (stops.length === 0) {
      out.push({ label: '', texts: paragraphs(card), nested: 0 });
      continue;
    }
    for (const stop of stops) out.push({ label: stop.getAttribute('aria-label') ?? '', texts: paragraphs(stop), nested: stop.querySelectorAll('[data-accessible]').length, row: stops.length > 1 });
    if (stops.length === 1 && stops[0] !== card) {
      // A single stop must hold all the card's text: anything outside it is a second, unlabelled thing to swipe through.
      const inside = new Set(paragraphs(stops[0]));
      const outside = paragraphs(card).filter((t) => !inside.has(t));
      if (outside.length) out.push({ label: '', texts: outside, nested: 0 });
    }
  }
  return out;
}
function assertOneStopEach(name: string, expected: number) {
  const found = cards();
  assert.ok(found.length >= expected, `${name}: ${found.length} cards, expected at least ${expected}`);
  for (const card of found) {
    assert.ok(card.label, `${name}: a card with no accessible label: ${card.texts.join(' | ')}`);
    assert.equal(card.nested, 0, `${name}: a stop inside a stop`);
    const label = norm(card.label);
    // A row is spoken its own way ("bed 11:00 pm, woke 7:00 am" for "11:00 pm to 7:00 am"): its figures must all be there.
    const wanted = card.row ? card.texts.flatMap((t) => t.match(/\d+(?::\d+)?/g) ?? []) : card.texts.map(norm);
    for (const text of wanted) assert.ok(label.includes(text), `${name}: the label "${card.label}" leaves out "${text}"`);
  }
}

beforeEach(() => {
  reads.clear();
  experiment.current = null;
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('Main lifts: the target is one stop, and the level is one stop with its figures', async () => {
  put(recordsSpec, { records: [{ exerciseName: 'Back Squat', estimated1rm: 140, achievedAt: `${day(3)}T12:00:00.000Z` }] });
  put(bodyOverviewSpec(today), { latestWeightKg: 80 });
  put(profileSpec, { user: { sex: 'male' } });
  put(exerciseHistorySpec('Back Squat'), { entries: [] });
  await mount(screens.MainLifts);
  const stops = [...doc().querySelectorAll('[data-kind=card] [data-accessible]')].map((el) => ({ label: el.getAttribute('aria-label') ?? '', texts: [...el.querySelectorAll('p')].map((p) => p.textContent ?? '') }));
  assert.ok(stops.some((s) => s.label.startsWith('Your target. ')));
  const level = stops.find((s) => s.label.startsWith('Level: '));
  assert.ok(level, 'the level is one stop');
  for (const text of level.texts) for (const figure of text.match(/\d+(?:\.\d+)?/g) ?? []) assert.ok(level.label.includes(figure), `the label leaves out ${figure}`);
});

test('Tape: each measurement’s figure and count are one stop', async () => {
  put(yearRowsSpec(today), { measuredOverview: [{ date: day(30), waistCm: 90, armCm: 38 }, { date: day(2), waistCm: 88.4, armCm: 38.6 }] });
  await mount(screens.WeightAndShape);
  await dom.click('Tape');
  assertOneStopEach('Tape', 2);
  // #4839 item 1: the card's children are spaced as every card's are (md), not tightened.
  for (const stop of doc().querySelectorAll('[data-kind=card] [data-accessible]')) assert.equal(stop.getAttribute('data-gap'), 'md');
});

test('Streaks: each streak card is one stop, and the cards for a missing goal are too', async () => {
  put(yearRowsSpec(today), { measuredOverview: [{ date: day(1), protein: 130, steps: 9000 }, { date: day(2), protein: 125, steps: 8500 }] });
  put(sleepSpec(today), [{ date: day(1), durationHours: 7.5 }, { date: day(2), durationHours: 7.2 }]);
  put(nutritionTargetsSpec, { proteinG: 120 });
  put(goalsSpec, { stepsGoal: null, stepsGoalType: 'daily' });
  put(weeklySpec, []);
  put(activityHistorySpec, { activityLogs: [] });
  await mount(screens.TargetsAndStreaks);
  assertOneStopEach('Streaks', 3);
  assert.match(doc().body.textContent ?? '', /No steps goal is set/, 'the missing-goal card is there');
});

test('Self-experiment: the experiment card is one stop that says its title, its start and its result', async () => {
  experiment.current = { behaviour: 'steps', metric: 'rhr', start: day(20) };
  put(yearRowsSpec(today), { measuredOverview: Array.from({ length: 34 }, (_, i) => ({ date: day(i), steps: 6000 + i * 100, restingHr: 55 + (i % 3) })) });
  await mount(screens.Mornings);
  await dom.click('A test');
  assertOneStopEach('Self-experiments', 1);
  const stop = doc().querySelector('[data-kind=card] [data-accessible]');
  assert.equal(stop?.getAttribute('data-gap'), 'md', 'the card’s children are spaced md, as before #4836');
});

test('Behaviour insights: each behaviour card is one stop with its headline', async () => {
  put(yearRowsSpec(today), { measuredOverview: Array.from({ length: 40 }, (_, i) => ({ date: day(i + 1), steps: 6000 + (i % 7) * 1500, waterMl: 2000, protein: 100, restingHr: 55 + (i % 4), hrv: 60 + (i % 5) })) });
  put(behaviourDaysSpec, { days: [] });
  await mount(screens.Mornings);
  assertOneStopEach('Behaviour insights', 2);
});

test('Your month: the card is one stop that includes the longest-streak sentence', async () => {
  const window = monthWindow(today, 'current');
  put(calendarSpec(window.year, window.month), { trainedDays: Object.fromEntries([1, 2, 3].map((d) => [`${today.slice(0, 8)}0${d}`, ['Upper']])), activityDays: {} });
  put(yearRowsSpec(today), { measuredOverview: [] });
  put(sleepSpec(today), []);
  put(recordsSpec, { records: [] });
  put(programSpec, { programs: [] });
  put(monthReviewSpec(window), {});
  await mount(screens.YourMonth);
  assertOneStopEach('Your month', 1);
  assert.match(cards().map((c) => c.label).join(' '), /Longest streak counts the days from first to last session/);
});

// #4839 item 4 kept these two empty states on a plain title; the second Trials hub review (#4924) moved them onto the shared notEnough line.
const SQUAT = [{ exerciseName: 'Back Squat', estimated1rm: 140, achievedAt: `${day(3)}T12:00:00.000Z` }];
test('Main lifts: a lift with no logged set says so for the rungs and for reps lost, with the shared not-enough line', async () => {
  put(recordsSpec, { records: SQUAT });
  put(exerciseHistorySpec('Back Squat'), { entries: [] });
  await mount(screens.MainLifts);
  assert.match(doc().body.textContent ?? '', /Not enough sessions yet: 0 of at least 1 of squat/);
  assert.match(doc().body.textContent ?? '', /Not enough sets yet: 0 of at least 1 of squat at 1 to \d+ reps/);
  assert.doesNotMatch(doc().body.textContent ?? '', /Not enough data yet/);
});
