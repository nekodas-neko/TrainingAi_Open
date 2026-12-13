import assert from 'node:assert/strict';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import {
  bedLine,
  clockSpreadMinutes,
  minutesOfDay,
  regularity,
  regularityNights,
  roundedSpread,
  spreadText,
} from '../src/features/trials/data/sleep-regularity.ts';

const TZ = 'Australia/Brisbane'; // UTC+10, no daylight saving
// A night whose bedtime is `bed` local on the evening before `date`, waking at `wake` local on `date`.
const night = (date: string, bed: string, wake: string, extra: object = {}) => {
  const prev = shiftDateStr(date, -1);
  const bedDay = Number(bed.slice(0, 2)) >= 12 ? prev : date;
  return { date, sleepStart: `${bedDay}T${bed}:00+10:00`, sleepEnd: `${date}T${wake}:00+10:00`, ...extra };
};

test('a clock time is read in the person’s timezone, not the device’s', () => {
  assert.equal(minutesOfDay('2026-12-10T13:30:00Z', TZ), 23 * 60 + 30);
  assert.equal(minutesOfDay('2026-12-10T13:30:00Z', 'UTC'), 13 * 60 + 30);
  assert.equal(minutesOfDay('not a time', TZ), null);
});

test('bedtimes either side of midnight are close together, not a day apart', () => {
  // 23:30, 00:00 and 00:30 are an hour wide, so a spread near 30 minutes, not hundreds.
  const spread = clockSpreadMinutes([23 * 60 + 30, 0, 30, 23 * 60 + 30, 0]);
  assert.ok(spread !== null && spread > 20 && spread < 40, String(spread));
});

test('identical times have no spread, and fewer than 5 nights give no figure', () => {
  assert.equal(clockSpreadMinutes([1380, 1380, 1380, 1380, 1380]), 0);
  assert.equal(clockSpreadMinutes([1380, 1380, 1380, 1380]), null);
});

test('about 70 minutes reads as the brief says, and rounds to 5', () => {
  assert.equal(roundedSpread(72), 70);
  assert.equal(spreadText(72), 'about 70 minutes');
  assert.equal(spreadText(2), 'under 5 minutes');
  assert.equal(spreadText(100), 'about 1 h 40 min');
});

test('the last 14 nights only, one per date, and partial or provisional nights are left out', () => {
  const today = '2026-12-12';
  const rows = [
    night('2026-12-12', '23:00', '06:30'),
    night('2026-12-11', '23:30', '06:30'),
    night('2026-12-10', '23:00', '06:30', { partialNightAt: '2026-12-10T08:00:00Z' }),
    night('2026-12-09', '23:00', '06:30', { recordingIncomplete: true }),
    night('2026-12-08', '23:00', '06:30', { provisional: true }),
    night('2026-12-07', '22:45', '06:00'),
    night('2026-11-28', '23:00', '06:30'), // 14 nights back from the 12th starts on the 29th
    night('2026-12-07', '01:00', '09:00'), // a second row for a date already counted
  ];
  const nights = regularityNights(rows, today, TZ);
  assert.deepEqual(nights.map((n) => n.date), ['2026-12-12', '2026-12-11', '2026-12-07']);
  assert.equal(nights[0].bed, 23 * 60);
  assert.equal(nights[0].wake, 6 * 60 + 30);
});

test('a remembered bedtime wins over the recorded start, and slash dates are read', () => {
  const [one] = regularityNights(
    [{ ...night('2026-12-12', '23:00', '06:30'), date: '2026/12/12', manualSleepStart: '2026-12-11T12:00:00Z' }],
    '2026-12-12',
    TZ,
  );
  assert.equal(one.date, '2026-12-12');
  assert.equal(one.bed, 22 * 60, '12:00 UTC is 22:00 in Brisbane');
});

test('with 5 or more nights the figure says how much the bedtime varies; fewer says so instead', () => {
  const today = '2026-12-12';
  const steady = ['11', '10', '09', '08', '07'].map((d, i) => night(`2026-12-${d}`, i % 2 ? '22:00' : '23:20', '06:30'));
  const view = regularity(regularityNights(steady, today, TZ));
  assert.equal(view.bedNights, 5);
  assert.match(bedLine(view), /^Your bedtime varies by about \d+ minutes\.$/);
  const few = regularity(regularityNights(steady.slice(0, 3), today, TZ));
  assert.equal(few.bedSpread, null);
  assert.match(bedLine(few), /Fewer than 5 nights/);
});
