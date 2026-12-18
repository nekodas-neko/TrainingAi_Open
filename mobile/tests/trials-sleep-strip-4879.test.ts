import assert from 'node:assert/strict';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-calendar-stubs.ts';
import { STRIP_MIN_NIGHTS, STRIP_NIGHTS, leftOutLines, stripState, stripView } from '../src/features/trials/data/sleep-strip.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

// #4879 idea 6: Sleep strip. Made-up nights; the clock is held at local midday of the fixture day (#4855).
const stubs = here('./trials-calendar-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/SleepStripTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'],
  },
  { from: src('components/SleepStripRow.tsx'), to: stubs, specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider'] },
]);
const { SleepStripTrialScreen } = await import('../src/features/trials/screens/SleepStripTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label') ?? '');
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(SleepStripTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const SLEEP = '/api/sleep-sessions';
const TODAY = '2026-12-17';
const BRISBANE = 'Australia/Brisbane'; // UTC+10, no clock change
beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) }); // 12:00 in Brisbane
  reset();
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

/** A night from local wall-clock times in Brisbane: bed on the evening before `date`, up on `date`. */
const night = (date: string, bed = '23:40', up = '07:05', over: Record<string, unknown> = {}) => {
  const prev = shiftDateStr(date, -1);
  const toIso = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+10:00`).toISOString();
  const bedDay = bed >= '12:00' ? prev : date;
  return { date, sleepStart: toIso(bedDay, bed), sleepEnd: toIso(date, up), ...over };
};
const full = () => Array.from({ length: STRIP_NIGHTS }, (_, i) => night(shiftDateStr(TODAY, -i), i % 7 >= 5 ? '00:30' : '23:10', i % 7 >= 5 ? '09:00' : '06:50'));

test('a night that crosses midnight is drawn as one bar, placed by the local clock', () => {
  const view = stripView([night('2026-12-16')], TODAY, BRISBANE);
  assert.equal(view.bars.length, 1);
  const [bar] = view.bars;
  // 23:40 is 5 h 40 min after the 6 pm axis start; the night is 7 h 25 min long, on an 18 h axis.
  assert.ok(Math.abs(bar.left - 340 / 1080) < 1e-9);
  assert.ok(Math.abs(bar.width - 445 / 1080) < 1e-9);
  assert.equal(bar.label, 'Wed, 16 Dec, fell asleep 11:40 pm, woke 7:05 am');
});

test('a partial night is left off and counted, as is one still being recorded and one with no times', () => {
  const rows = [
    night('2026-12-16'),
    night('2026-12-15', '23:40', '07:05', { partialNightAt: '2026-12-15T10:00:00Z' }),
    night('2026-12-14', '23:40', '07:05', { recordingIncomplete: true }),
    night('2026-12-13', '23:40', '07:05', { provisional: true }),
    { date: '2026-12-12', sleepStart: null, sleepEnd: null },
    night('2026-12-16', '22:00', '06:00'),
    night(shiftDateStr(TODAY, -STRIP_NIGHTS), '23:40', '07:05'),
  ];
  const view = stripView(rows, TODAY, BRISBANE);
  assert.deepEqual(view.bars.map((b) => b.date), ['2026-12-16']);
  assert.equal(view.bars[0].label.includes('11:40 pm'), true, 'the first row of a repeated date is the night');
  assert.equal(view.partial, 2);
  assert.equal(view.recording, 1);
  assert.equal(view.noTimes, 1);
  assert.deepEqual(leftOutLines(view), ['2 nights left off: only part of the night was recorded.', '1 night left off: still being recorded.', '1 night left off: no start and end time on this phone.']);
});

test('a clock-change night keeps the local times it was recorded at', () => {
  // Sydney moves its clocks back at 3 am on 5 Apr 2026: 02:30 happens twice and the night is an hour longer.
  const rows = [{ date: '2026-04-05', sleepStart: '2026-04-04T13:00:00Z', sleepEnd: '2026-04-04T21:30:00Z' }]; // 00:00 AEDT to 07:30 AEST
  const view = stripView(rows, '2026-04-05', 'Australia/Sydney');
  assert.equal(view.bars[0].label, 'Sun, 5 Apr, fell asleep 12:00 am, woke 7:30 am');
  assert.ok(Math.abs(view.bars[0].width - 510 / 1080) < 1e-9, 'its length is the real 8 h 30 min');
});

test('the same instants read in another zone show that zone’s times', () => {
  const rows = [night('2026-12-16')];
  assert.match(stripView(rows, TODAY, 'Pacific/Auckland').bars[0].label, /fell asleep 2:40 am, woke 10:05 am/);
});

test('states: empty, a short history and a full one', () => {
  assert.equal(stripState(stripView([], TODAY, BRISBANE)), 'empty');
  assert.equal(stripState(stripView(full().slice(0, STRIP_MIN_NIGHTS - 1), TODAY, BRISBANE)), 'few');
  assert.equal(stripState(stripView(full(), TODAY, BRISBANE)), 'ready');
});

test('rendered: one stop for each night with its words, no verdict wording', async () => {
  control.reads[SLEEP] = { data: full() };
  await render();
  const all = stops();
  assert.equal(all.length, STRIP_NIGHTS);
  assert.ok(all.includes('Wed, 16 Dec, fell asleep 11:10 pm, woke 6:50 am'), all.slice(0, 3).join(' | '));
  assert.doesNotMatch(text().replace(/does not score them or compare them with a target/, ''), /because|caused|should|try |good|bad|poor|target|regularity/i);
});

test('rendered: a short history says not enough, empty, a failed read with Retry, and the Trial off', async () => {
  control.reads[SLEEP] = { data: full().slice(0, 2) };
  await render();
  assert.match(text(), /Not enough nights yet: 2 of at least 3 in the last 28\./);
  control.reads[SLEEP] = { data: [] };
  await render();
  assert.match(text(), /No nights in the last 28 days/);
  control.reads[SLEEP] = { data: null, error: 'down', loading: false };
  await render();
  assert.match(text(), /Couldn’t load your sleep/);
  await dom.click('Retry');
  assert.equal(control.refreshed, 1);
  control.gate = 'off';
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.some((a) => a.gate === 'off'));
});

test('the Sleep strip is in the hub in the hub’s style and forgets the 56-night view when switched off', () => {
  const trial = trialById('sleep-strip')!;
  assert.equal(trial.name, 'Sleep strip');
  assert.equal(trial.screen, 'more-trial-sleep-strip');
  assert.ok(trial.sentence.length >= 60 && trial.sentence.length <= 100 && trial.sentence.endsWith('.'));
  const views = TRIAL_VIEWS['sleep-strip']();
  assert.equal(views.length, 1);
  assert.equal(views[0].path, SLEEP);
  assert.equal(views[0].queryMatches?.({ days: '56' }), true);
  assert.equal(views[0].queryMatches?.({ days: '30' }), false);
});

test('a 2 pm to 4 pm sleep is left off and named, not drawn as a 1-minute bar (#4890)', () => {
  const nap = { date: '2026-12-16', sleepStart: new Date('2026-12-16T14:00:00+10:00').toISOString(), sleepEnd: new Date('2026-12-16T16:00:00+10:00').toISOString() };
  const view = stripView([nap, night('2026-12-15'), night('2026-12-14'), night('2026-12-13')], TODAY, BRISBANE);
  assert.equal(view.bars.length, 3);
  assert.ok(!view.bars.some((b) => b.date === '2026-12-16'));
  assert.equal(view.afternoon, 1);
  assert.deepEqual(leftOutLines(view), ['1 sleep left off: started between midday and 6 pm, which this clock does not cover.']);
});

test('a sleep starting exactly at midday is left off: the clock ends there, so it is never drawn past the right edge', () => {
  const noon = { date: '2026-12-16', sleepStart: new Date('2026-12-16T12:00:00+10:00').toISOString(), sleepEnd: new Date('2026-12-16T13:00:00+10:00').toISOString() };
  const view = stripView([noon, night('2026-12-15'), night('2026-12-14'), night('2026-12-13')], TODAY, BRISBANE);
  assert.ok(!view.bars.some((b) => b.date === '2026-12-16'));
  assert.equal(view.afternoon, 1);
});
