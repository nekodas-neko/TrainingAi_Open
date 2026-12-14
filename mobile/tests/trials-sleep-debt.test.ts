import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  debtLabel,
  debtLine,
  durationText,
  isPaused,
  needFromParts,
  partsFromNeed,
  parseNeed,
  setPaused,
  sleepDebt,
  type SleepNight,
} from '../src/features/trials/data/sleep-debt.ts';
import { shiftDateStr } from '@trainingai/shared/date-utils';

const TODAY = '2026-12-12';
const NEED = 8 * 60;
// One night per day, `hours` slept, counted back from today (0 = today).
const night = (back: number, hours: number, extra: Partial<SleepNight> = {}): SleepNight => ({ date: shiftDateStr(TODAY, -back), durationHours: hours, ...extra });

test('short nights add, long nights pay back, and the total never goes below zero', () => {
  // Oldest to newest: 6 h (+120), 7 h (+60), 10 h (-120 -> 60), 9 h (-60 -> 0), 11 h (-180 -> floored at 0), 7 h (+60), 8 h (0)
  const nights = [night(6, 6), night(5, 7), night(4, 10), night(3, 9), night(2, 11), night(1, 7), night(0, 8)];
  const debt = sleepDebt(nights, NEED, [], TODAY, 7);
  assert.equal(debt.nights, 7);
  assert.equal(debt.debtMinutes, 60);
  // Without the floor the total would read 120 + 60 - 120 - 60 - 180 + 60 = -120.
  assert.equal(sleepDebt([night(3, 10), night(2, 10), night(1, 10), night(0, 6)], NEED, [], TODAY, 7).debtMinutes, 120);
});

test('the 7-night window reads 7 dates back and the 14-night window 14, today included', () => {
  const nights = [night(13, 4), night(7, 4), night(6, 7), night(1, 7), night(0, 7), night(14, 0.5)];
  assert.equal(sleepDebt(nights, NEED, [], TODAY, 7).nights, 3);
  assert.equal(sleepDebt(nights, NEED, [], TODAY, 7).debtMinutes, 180);
  assert.equal(sleepDebt(nights, NEED, [], TODAY, 14).nights, 5, 'the night 14 back is outside');
});

test('a partial, provisional, unmeasured or repeated night is not counted, and slash dates are read', () => {
  const nights: SleepNight[] = [
    night(0, 6, { partialNightAt: '2026-12-12T08:00:00Z' }),
    night(1, 6, { recordingIncomplete: true }),
    night(2, 6, { provisional: true }),
    { date: '2026/12/09', durationHours: 7 },
    { date: '2026-12-09', durationHours: 1 }, // a second row for a date already counted
    { date: '2026-12-08', durationHours: null },
    { date: '2026-12-07', durationHours: 0 },
    night(4, 7),
    night(5, 7),
  ];
  const debt = sleepDebt(nights, NEED, [], TODAY, 7);
  assert.equal(debt.nights, 3);
  assert.equal(debt.debtMinutes, 180);
});

test('too few nights gives no figure and says so plainly', () => {
  const debt = sleepDebt([night(1, 6), night(0, 6)], NEED, [], TODAY, 7);
  assert.equal(debt.debtMinutes, null);
  assert.equal(debtLine(debt), 'Not enough nights yet: 2 of at least 3 in the last 7.');
  assert.equal(debtLabel(debt), 'Last 7 nights: Not enough nights yet: 2 of at least 3 in the last 7.');
});

test('paused nights are left out, a closed pause covers only its own days, and an open one runs to today', () => {
  const nights = [night(6, 5), night(5, 5), night(4, 5), night(3, 5), night(2, 5), night(1, 5), night(0, 5)];
  // The night dated the day a pause began ended before it, so it stays in (#4734).
  assert.equal(sleepDebt(nights, NEED, [{ from: shiftDateStr(TODAY, -4), to: shiftDateStr(TODAY, -2) }], TODAY, 7).nights, 5);
  assert.equal(sleepDebt(nights, NEED, [{ from: shiftDateStr(TODAY, -2), to: null }], TODAY, 7).nights, 5);
  let state = parseNeed(null);
  assert.equal(isPaused(state, TODAY), false);
  state = setPaused({ ...state, needMinutes: NEED }, true, '2026-12-10');
  assert.equal(isPaused(state, TODAY), true);
  assert.equal(setPaused(state, true, TODAY), state, 'pausing twice changes nothing');
  state = setPaused(state, false, '2026-12-11');
  assert.deepEqual(state.pauses, [{ from: '2026-12-10', to: '2026-12-11' }]);
  assert.equal(isPaused(state, TODAY), false);
});

test('the need is typed as hours and minutes, 4 h to 12 h, and a bad value is no need', () => {
  assert.equal(needFromParts('7', '30'), 450);
  assert.equal(needFromParts('8', ''), 480);
  assert.equal(needFromParts('12', '0'), 720);
  assert.equal(needFromParts('4', '0'), 240);
  for (const [h, m] of [['3', '59'], ['12', '1'], ['13', '0'], ['', '30'], ['7', '60'], ['7.5', '0'], ['-8', '0'], ['abc', '0']]) {
    assert.equal(needFromParts(h, m), null, `${h} h ${m} min`);
  }
});

test('Cancel shows the saved need again: the stepper text round-trips and no draft survives it', () => {
  assert.deepEqual(partsFromNeed(450), { hours: '7', minutes: '30' });
  assert.deepEqual(partsFromNeed(480), { hours: '8', minutes: '0' });
  for (const saved of [240, 455, 720]) {
    const parts = partsFromNeed(saved);
    assert.equal(needFromParts(parts.hours, parts.minutes), saved);
  }
  // The screen sets the stepper text from this on Cancel, so an abandoned 11 h 55 draft is gone.
  const draft = { hours: '11', minutes: '55' };
  assert.notDeepEqual(draft, partsFromNeed(450));
});

test('nothing is stored by default, and a damaged or out-of-range saved need is no need', () => {
  assert.equal(parseNeed(null).needMinutes, null);
  assert.equal(parseNeed('not json').needMinutes, null);
  assert.equal(parseNeed(JSON.stringify({ needMinutes: 30, pauses: [] })).needMinutes, null);
  assert.equal(parseNeed(JSON.stringify({ needMinutes: 480, pauses: 'x' })).needMinutes, 480);
  assert.deepEqual(parseNeed(JSON.stringify({ needMinutes: 480, pauses: [{ from: '2026-12-01', to: null }] })).pauses, [{ from: '2026-12-01', to: null }]);
});

test('the wording is one plain figure with its unit, neutral and without advice', () => {
  assert.equal(durationText(200), '3 h 20 min');
  assert.equal(durationText(180), '3 h');
  assert.equal(durationText(40), '40 min');
  const behind = sleepDebt([night(2, 6), night(1, 6), night(0, 6.5)], NEED, [], TODAY, 7);
  assert.equal(debtLine(behind), '5 h 30 min behind your own target.');
  assert.equal(debtLabel(behind), 'Last 7 nights: 5 h 30 min behind your own target. Based on 3 nights.');
  const even = sleepDebt([night(2, 9), night(1, 8), night(0, 8)], NEED, [], TODAY, 7);
  assert.equal(debtLine(even), 'Nothing behind your own target.');
});

test('the screen asks for the need first, keeps it on the phone, and labels each window for TalkBack', () => {
  const source = readFileSync(new URL('../src/features/trials/screens/SleepDebtTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(source, /How much sleep do you aim for each night\?/);
  assert.match(source, /accessibilityLabel=\{debtLabel\(debt\)\}/);
  assert.match(source, /Couldn’t load your sleep/);
  assert.doesNotMatch(source, /you should|try to|recommend|catch up|deprived/i);
  const storage = readFileSync(new URL('../src/features/trials/data/sleep-debt.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(storage, /fetch\(|\.post\(|\.put\(/, 'the need is never sent anywhere');
});

test('switching the trial off removes the typed sleep need from the phone', () => {
  const hook = readFileSync(new URL('../src/features/trials/data/useTrials.ts', import.meta.url), 'utf8');
  assert.match(hook, /if \(id === 'sleep-debt'\) \{\s*clearHeldSleepNeed\(\);\s*void scoped\.remove\(SLEEP_NEED_KEY\)/);
});

test('pausing today keeps the night that ended this morning, and a pause and resume on one day leaves out nothing', () => {
  const nights = [night(2, 5), night(1, 5), night(0, 5)];
  let state = setPaused({ ...parseNeed(null), needMinutes: NEED }, true, TODAY);
  assert.equal(sleepDebt(nights, NEED, state.pauses, TODAY, 7).nights, 3, "today's night ended before the pause");
  state = setPaused(state, false, TODAY);
  assert.deepEqual(state.pauses, [{ from: TODAY, to: TODAY }]);
  assert.equal(sleepDebt(nights, NEED, state.pauses, TODAY, 7).nights, 3);
  // Tomorrow, with the pause still open, the night that ends then is left out and today's stays.
  const tomorrow = shiftDateStr(TODAY, 1);
  const open = setPaused({ ...parseNeed(null), needMinutes: NEED }, true, TODAY).pauses;
  assert.equal(sleepDebt([...nights, { date: tomorrow, durationHours: 5 }], NEED, open, tomorrow, 7).nights, 3);
});

test('the need editor has a Cancel that leaves the saved target alone, shown only when there is one to keep (#4734)', () => {
  const source = readFileSync(new URL('../src/features/trials/screens/SleepDebtTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(source, /needMinutes !== null && \(\s*<AppButton title="Cancel"[^>]*onPress=\{\(\) => \{\s*showNeed\(needMinutes\);\s*setEditing\(false\);/);
  // The draft is reset from the saved need on Cancel, by the same helper the tests above pin.
  assert.match(source, /const parts = partsFromNeed\(saved\);\s*setHours\(parts\.hours\);\s*setMinutes\(parts\.minutes\);/);
});
