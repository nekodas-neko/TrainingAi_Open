import assert from 'node:assert/strict';
import { formatTimeOfDay, shiftDateStr } from '@trainingai/shared/date-utils';
import { wokeAt } from '@trainingai/shared/health/actual-sleep-window';
import { test } from 'node:test';
import { STRIP_MIN_NIGHTS, STRIP_NIGHTS, leftOutLines, stripState, stripView } from '../src/features/trials/data/sleep-strip.ts';

// #4879 idea 6: the strip's maths, now drawn on Bed and wake times (#4612; rendered in trials-bed-and-wake-4612). Made-up nights.
const TODAY = '2026-12-17';
const BRISBANE = 'Australia/Brisbane'; // UTC+10, no clock change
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

test('#5113: a night that ends awake shows the wake time the Sleep card shows, in the words and the bar', () => {
  // 30 five-minute blocks from 23:00 to 01:30, the last 6 awake: woke at 01:00, window ends at 01:30.
  const row = { ...night('2026-12-16', '23:00', '01:30'), sleepPhase5Min: '2'.repeat(24) + '4'.repeat(6) };
  const [bar] = stripView([row], TODAY, BRISBANE).bars;
  assert.equal(bar.label, 'Wed, 16 Dec, fell asleep 11:00 pm, woke 1:00 am');
  assert.ok(Math.abs(bar.width - 120 / 1080) < 1e-9);
  assert.equal(formatTimeOfDay(wokeAt(row)!, BRISBANE), '1:00 am');
});
