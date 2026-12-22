import assert from 'node:assert/strict';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-wear-steps-stubs.ts';
import { READING_NOTE, movementLine, readingWeeks, weekText } from '../src/features/trials/data/resting-hr-readings.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { notEnough } from '../src/features/trials/data/not-enough.ts';
import { trialById } from '../src/features/trials/registry.ts';

// #4861 item 3: Resting heart rate, three readings. Made-up numbers; the clock is held at local midday of the fixture day (#4855).
const stubs = here('./trials-wear-steps-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/RestingHrReadingsTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'],
  },
  { from: src('components/SpokenRow.tsx'), to: stubs, specifiers: ['../../../shared/ui'] },
]);
const { RestingHrReadingsTrialScreen } = await import('../src/features/trials/screens/RestingHrReadingsTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(RestingHrReadingsTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const BODY = '/api/body-metadata';
const SLEEP = '/api/sleep-sessions';
const TODAY = '2026-12-17';
// The newest week is 11 to 17 Dec (7 days ending yesterday, 16 Dec): its days are `day(1)` .. `day(7)` back from today.
const day = (back: number) => shiftDateStr(TODAY, -back);
const body = (back: number, restingHeartRate: number | null) => ({ date: day(back), restingHeartRate });
const night = (back: number, lowestHeartRate: number | null, avgHeartRate: number | null, over: Record<string, unknown> = {}) => ({ date: day(back), lowestHeartRate, avgHeartRate, ...over });
const full = (offset: number) => ({
  body: [1, 2, 3, 4, 5].map((i) => body(offset + i, 56 + (i % 3))),
  nights: [1, 2, 3, 4, 5].map((i) => night(offset + i, 50 + (i % 2), 54 + (i % 3))),
});

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('a full history: each week’s middle values of the three stored readings, side by side', () => {
  const weeks = [0, 7, 14, 21, 28, 35, 42, 49].map(full);
  const view = readingWeeks(TODAY, weeks.flatMap((w) => w.body), weeks.flatMap((w) => w.nights));
  assert.equal(view.weeks.length, 8);
  assert.equal(view.weeks[7].to, '2026-12-16');
  assert.equal(view.weeks[0].from, '2026-10-22');
  const newest = view.weeks[7].readings;
  // Day resting over 1..5 back: 57, 58, 56, 57, 58 (i % 3 + 56 -> 57,58,56,57,58): middle 57. Lowest: 51,50,51,50,51 -> 51. Average: 55,56,54,55,56 -> 55.
  assert.deepEqual([newest.day.value, newest.low.value, newest.avg.value], [57, 51, 55]);
  assert.equal(weekText(view.weeks[7]), 'Day resting 57 bpm, night lowest 51 bpm, night average 55 bpm');
});

test('a week with fewer than the minimum says not enough, through notEnough, and gives no figure', () => {
  const view = readingWeeks(TODAY, [body(1, 58), body(2, 59)], [night(1, 51, 55)]);
  const newest = view.weeks[7];
  assert.equal(newest.readings.day.value, null);
  assert.equal(weekText(newest), `${notEnough('readings', 2, 3)}.`);
  assert.equal(weekText(newest), 'Not enough readings yet: 2 of at least 3.');
  assert.equal(weekText(view.weeks[0]), 'No readings');
});

test('a week missing one of the three readings shows the other two; a thin one says so in place', () => {
  const nights = [1, 2, 3, 4].map((i) => night(i, null, 55 + (i % 2)));
  const days = [1, 2, 3, 4].map((i) => body(i, 58));
  const view = readingWeeks(TODAY, days, nights);
  assert.equal(weekText(view.weeks[7]), 'Day resting 58 bpm, night average 56 bpm');
  const thin = readingWeeks(TODAY, days, [night(1, 51, 55), night(2, 50, 55)]);
  assert.equal(weekText(thin.weeks[7]), 'Day resting 58 bpm, night lowest: not enough nights yet: 2 of at least 3, night average: not enough nights yet: 2 of at least 3');
});

test('a night still recording, a zero and a day outside the weeks are left out; a partial night keeps its heart rate (#4874)', () => {
  const nights = [
    night(1, 51, 55),
    night(2, 51, 55),
    night(3, 51, 55, { provisional: true }),
    night(4, 40, 44, { partialNightAt: '2026-12-13T08:00:00.000Z' }),
    night(5, 40, 44, { recordingIncomplete: true }),
    night(0, 51, 55),
    night(6, 0, 0),
  ];
  const view = readingWeeks(TODAY, [body(0, 70), body(1, 58), body(2, 58), body(3, 58)], nights);
  assert.equal(view.weeks[7].readings.low.n, 4, 'the two ordinary nights and the two partial ones; heart rate is a real measurement of real sleep');
  assert.equal(view.weeks[7].readings.avg.n, 4);
  assert.equal(view.weeks[7].readings.low.value, 45.5, 'the middle of 40, 40, 51, 51');
  assert.equal(view.weeks[7].readings.day.n, 3, 'today is not in the weeks');
  assert.match(READING_NOTE, /marked partial keep their heart rate/);
});

test('the line when the readings move apart says how each moved, and is left out when they moved alike or only one has figures', () => {
  const older = full(49);
  const newer = { body: older.body.map((_, i) => body(i + 1, 58)), nights: [1, 2, 3, 4, 5].map((i) => night(i, 55, 55)) };
  const apart = readingWeeks(TODAY, [...older.body, ...newer.body], [...older.nights, ...newer.nights]);
  assert.match(movementLine(apart)!, /^From the first week with a figure to the last: Day resting up \d bpm, night lowest up \d bpm, night average (up|down|did not move)/);
  const alike = readingWeeks(TODAY, [...[1, 2, 3].map((i) => body(i, 60)), ...[50, 51, 52].map((i) => body(i, 60))], []);
  assert.equal(movementLine(alike), null);
  const same = readingWeeks(
    TODAY,
    [...[1, 2, 3].map((i) => body(i, 60)), ...[50, 51, 52].map((i) => body(i, 58))],
    [...[1, 2, 3].map((i) => night(i, 52, 56)), ...[50, 51, 52].map((i) => night(i, 50, 54))],
  );
  assert.equal(movementLine(same), null, 'all three moved the same: nothing moved apart');
});

test('rendered: one stop per week with its figures, and the line when the readings move apart', async () => {
  const older = full(49);
  const newer = { body: [1, 2, 3, 4, 5].map((i) => body(i, 56)), nights: [1, 2, 3, 4, 5].map((i) => night(i, 55, 56)) };
  control.reads[BODY] = { data: { measuredOverview: [...older.body, ...newer.body] } };
  control.reads[SLEEP] = { data: [...older.nights, ...newer.nights] };
  await render();
  const stops = [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label') ?? '');
  assert.equal(stops.length, 9, 'the line and 8 weeks');
  assert.ok(stops.some((l) => /11 Dec to 17 Dec|10 Dec to 16 Dec/.test(l) && /Day resting 56 bpm, night lowest 55 bpm, night average 56 bpm/.test(l)), stops.join(' | '));
  assert.match(text(), /From the first week with a figure to the last/);
  assert.doesNotMatch(text(), /should|try |normal|healthy|risk/i);
});

test('rendered: an empty history, a failed read with Retry, and the Trial off', async () => {
  control.reads[BODY] = { data: { measuredOverview: [] } };
  control.reads[SLEEP] = { data: [] };
  await render();
  assert.match(text(), /No resting heart rate in these weeks/);
  control.reads[BODY] = { data: { measuredOverview: [body(1, 58)] } };
  control.reads[SLEEP] = { data: null, error: 'down', loading: false };
  await render();
  assert.match(text(), /Couldn’t load your heart rate/);
  await dom.click('Retry');
  assert.equal(control.refreshed, 2);
  control.gate = 'off';
  await render();
  assert.equal(text(), 'off');
});

test('Resting heart rate, three readings is in the hub with a sentence in the hub’s style, and forgets the shared views with the last Trial', () => {
  const trial = trialById('resting-hr-readings')!;
  assert.equal(trial.name, 'Resting heart rate, three readings');
  assert.equal(trial.screen, 'more-trial-resting-hr-readings');
  assert.ok(trial.sentence.length >= 60 && trial.sentence.length <= 100 && trial.sentence.endsWith('.'));
  assert.deepEqual(TRIAL_VIEWS['resting-hr-readings']().map((v) => v.path), ['/api/body-metadata', '/api/sleep-sessions']);
});
