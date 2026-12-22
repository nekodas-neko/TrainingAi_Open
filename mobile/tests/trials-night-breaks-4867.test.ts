import assert from 'node:assert/strict';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { control, reset } from './fixtures/trials-calendar-stubs.ts';
import { BREAK_HOURS, BREAK_MIN_NIGHTS, breaksState, breaksView, hourName, nightBreaks, noWindowLine, summaryLines } from '../src/features/trials/data/night-breaks.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';

// #4867 item 2: When the night breaks. Made-up nights; the clock is held at local midday of the fixture day (#4855).
const stubs = here('./trials-calendar-stubs.ts');
const src = (file: string) => here(`../../src/features/trials/${file}`);
const dom = await loadDom([
  {
    from: src('screens/NightBreaksTrialScreen.tsx'),
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../data/useTrialResource', '../components/TrialOff'],
  },
  { from: src('components/BreakHourRow.tsx'), to: stubs, specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider'] },
]);
const { NightBreaksTrialScreen } = await import('../src/features/trials/screens/NightBreaksTrialScreen.tsx');
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const stops = () => [...doc().querySelectorAll('[data-accessible]')].map((el) => el.getAttribute('aria-label') ?? '');
const render = async () => {
  await dom.act(async () => dom.root.render(dom.h(NightBreaksTrialScreen, { onBack: () => {} })));
  await dom.act(async () => dom.wait(10));
};
const SLEEP = '/api/sleep-sessions';
const TODAY = '2026-12-17';

/** A night from its stage digits: 5 minutes each, `4` awake, `2` light sleep. */
const night = (date: string, codes: string | null, over: Record<string, unknown> = {}) => {
  const start = new Date(`${date.replace(/\//g, "-")}T00:00:00Z`).getTime() - 8 * 3600_000;
  return {
    date,
    sleepStart: new Date(start).toISOString(),
    sleepEnd: new Date(start + (codes?.length ?? 96) * 300_000).toISOString(),
    phaseWindowStart: new Date(start).toISOString(),
    phaseWindowEnd: new Date(start + (codes?.length ?? 96) * 300_000).toISOString(),
    sleepPhase5Min: codes,
    ...over,
  };
};
const sleepFor = (awakeAt: number, epochs: number) => `44${'2'.repeat(awakeAt)}${'4'.repeat(epochs)}${'2'.repeat(40)}44`;
/** 30 nights: 10 with 20 awake minutes in the fifth hour (4 to 5 h), 20 with 10. */
const full = () => Array.from({ length: 30 }, (_, i) => night(shiftDateStr(TODAY, -i), sleepFor(48, i % 3 === 0 ? 4 : 2)));

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 2, 0, 0) });
  reset();
});
afterEach(() => mock.timers.reset());
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('awake minutes are counted by the hour after falling asleep; the time getting to sleep and after the last sleep are not breaks', () => {
  const result = nightBreaks(night('2026-12-16', sleepFor(48, 2)))!;
  assert.equal(result.awakeMinutes, 10);
  assert.equal(result.byHour[4], 10, 'the awake blocks are 48 blocks (4 h) after the first block of sleep');
  assert.equal(result.periods[4], 1);
  assert.equal(result.byHour.reduce((a, b) => a + b, 0), 10, 'the 2 leading and 2 trailing awake blocks are not counted');
});

test('an awake period over an hour line puts each block in its own hour and counts once, in the hour it began', () => {
  const result = nightBreaks(night('2026-12-16', sleepFor(11, 2)))!;
  assert.deepEqual(result.byHour.slice(0, 3), [5, 5, 0]);
  assert.deepEqual(result.periods.slice(0, 3), [1, 0, 0]);
});

test('a night with no awake period is a night with no breaks, not a night left out', () => {
  const view = breaksView([night('2026-12-16', '2'.repeat(80))], TODAY);
  assert.equal(view.staged.length, 1);
  assert.equal(view.staged[0].awakeMinutes, 0);
  assert.equal(view.peakHour, null);
  assert.deepEqual(summaryLines(view), ['No awake periods in these 1 night.']);
});

test('a partial night, a night still being recorded, a repeated date and a night outside the window are left out', () => {
  const rows = [
    night('2026-12-16', sleepFor(48, 2)),
    night('2026-12-15', sleepFor(48, 2), { partialNightAt: '2026-12-15T10:00:00Z' }),
    night('2026-12-14', sleepFor(48, 2), { recordingIncomplete: true }),
    night('2026-12-13', sleepFor(48, 2), { provisional: true }),
    night('2026-12-16', sleepFor(10, 6)),
    night(shiftDateStr(TODAY, -30), sleepFor(48, 2)),
    night('2026/12/12', sleepFor(48, 2)),
  ];
  const view = breaksView(rows, TODAY);
  assert.deepEqual(view.staged.map((n) => n.date).sort(), ['2026-12-12', '2026-12-16']);
  assert.equal(view.staged.find((n) => n.date === '2026-12-16')!.awakeMinutes, 10, 'the first row of a date is the night');
  assert.equal(view.nights, 2);
});

test('a night with no stage sequence is a night with none, and the state says the sequence is not on the phone', () => {
  const rows = [night('2026-12-16', null), night('2026-12-15', ''), night('2026-12-14', '4'.repeat(30))];
  const view = breaksView(rows, TODAY);
  assert.equal(view.nights, 3);
  assert.equal(view.staged.length, 0);
  assert.equal(breaksState(view), 'no-stages');
  assert.equal(breaksState(breaksView([], TODAY)), 'empty');
});

const NO_TIMES = { sleepStart: null, sleepEnd: null, phaseWindowStart: null, phaseWindowEnd: null };

test('a night with a stage sequence but no times has its own state, apart from a night with no sequence (#4870)', () => {
  const rows = [night('2026-12-16', sleepFor(48, 2), NO_TIMES), night('2026-12-15', sleepFor(48, 2), NO_TIMES), night('2026-12-14', null)];
  const view = breaksView(rows, TODAY);
  assert.equal(view.codedNoWindow, 2);
  assert.equal(breaksState(view), 'no-window');
  assert.equal(noWindowLine(view), '2 nights of 3 have a stage sequence but no times for when it started and ended, so there is nothing to show about when the night broke.');
  // Nights with no sequence at all, or every block awake, are still the sequence not being on the phone.
  assert.equal(breaksState(breaksView([night('2026-12-16', null), night('2026-12-15', '4'.repeat(30), NO_TIMES)], TODAY)), 'no-stages');
});

test('a full 30 nights: the busiest hour, the mean a night and how many nights had 20 or more minutes', () => {
  const view = breaksView(full(), TODAY);
  assert.equal(view.staged.length, 30);
  assert.equal(breaksState(view), 'ready');
  assert.equal(view.peakHour, 4);
  assert.equal(view.longNights, 10);
  assert.equal(Math.round(view.meanMinutes!), 13);
  assert.deepEqual(summaryLines(view), ['Most of the time in awake periods during the night falls 4 to 5 h after falling asleep, 13 min a night on average.', '10 of 30 nights had 20 or more minutes in awake periods during the night.']);
  assert.equal(view.hours.length, BREAK_HOURS);
  assert.equal(hourName(0), '0 to 1 h');
  assert.equal(hourName(BREAK_HOURS - 1), '11 h or later');
});

test('a short history is not enough nights, said with what there is and what is needed', () => {
  const view = breaksView(full().slice(0, BREAK_MIN_NIGHTS - 1), TODAY);
  assert.equal(breaksState(view), 'few');
  assert.equal(breaksState(breaksView(full().slice(0, BREAK_MIN_NIGHTS), TODAY)), 'ready');
});

test('rendered: a full history shows the summary, then one stop for each hour with its label and figure', async () => {
  control.reads[SLEEP] = { data: full() };
  await render();
  const all = stops();
  assert.equal(all.length, 1 + BREAK_HOURS, 'the summary and each hour');
  assert.ok(all.includes('Most of the time in awake periods during the night falls 4 to 5 h after falling asleep, 13 min a night on average. 10 of 30 nights had 20 or more minutes in awake periods during the night.'), all.join(' | '));
  assert.ok(all.includes('4 to 5 h after falling asleep: 13.3 min a night, 30 awake periods'), all.join(' | '));
  assert.ok(all.includes('0 to 1 h after falling asleep: no awake time'));
  assert.doesNotMatch(text(), /because|caused|should|try |good|bad|poor/i);
});

test('rendered: no stage sequence says so, too few nights says not enough, an empty history, a failed read and the Trial off', async () => {
  control.reads[SLEEP] = { data: [night('2026-12-16', null), night('2026-12-15', null)] };
  await render();
  assert.match(text(), /The stage sequence isn’t on this phone/);
  control.reads[SLEEP] = { data: [night('2026-12-16', sleepFor(48, 2), NO_TIMES), night('2026-12-15', sleepFor(48, 2), NO_TIMES)] };
  await render();
  assert.match(text(), /The night’s times aren’t on this phone/);
  assert.match(text(), /2 nights of 2 have a stage sequence but no times for when it started and ended/);
  assert.doesNotMatch(text(), /stage sequence isn’t on this phone/, 'the sequence is on the phone; its times are not');
  control.reads[SLEEP] = { data: full().slice(0, 4) };
  await render();
  assert.match(text(), /Not enough nights yet: 4 of at least 7 with a stage sequence in the last 30\./);
  control.reads[SLEEP] = { data: [] };
  await render();
  assert.match(text(), /No nights in the last 30 days/);
  control.reads[SLEEP] = { data: null, error: 'down', loading: false };
  await render();
  assert.match(text(), /Couldn’t load your sleep/);
  assert.match(text(), /Check your connection and try again\./);
  await dom.click('Retry');
  assert.equal(control.refreshed, 1);
  control.gate = 'off';
  await render();
  assert.equal(text(), 'off');
  assert.ok(control.asked.some((a) => a.gate === 'off'), 'the read is asked for through the gate, which keeps it from the network');
});

test('When the night breaks is in the hub with a sentence in the hub’s style, and owns no saved view to forget', () => {
  const trial = trialById('night-breaks')!;
  assert.equal(trial.name, 'When the night breaks');
  assert.equal(trial.screen, 'more-trial-night-breaks');
  assert.ok(trial.sentence.length >= 60 && trial.sentence.length <= 100 && trial.sentence.endsWith('.'));
  assert.deepEqual(TRIAL_VIEWS['night-breaks'](), []);
});

test('#4874: the hub sentence and the screen caption say awake periods during the night, never "awake minutes"', async () => {
  const sentence = trialById('night-breaks')!.sentence;
  assert.match(sentence, /awake periods during the night/);
  assert.doesNotMatch(sentence, /awake minutes/i);
  assert.ok(sentence.length >= 60 && sentence.length <= 100 && sentence.endsWith('.'), String(sentence.length));
  control.reads[SLEEP] = { data: full() };
  await render();
  assert.match(text(), /Minutes in awake periods during the night/);
  assert.doesNotMatch(text(), /awake minutes/i);
});
