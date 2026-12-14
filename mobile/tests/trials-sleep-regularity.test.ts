import assert from 'node:assert/strict';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { computeSleepStartConsistency } from '@trainingai/shared/health/sleep-consistency';
import {
  bedLine,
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
  const nights = regularityNights(rows, today);
  assert.deepEqual(nights.map((n) => n.date), ['2026-12-12', '2026-12-11', '2026-12-07']);
  assert.equal(nights[0].bedAt, '2026-12-11T23:00:00+10:00');
  assert.equal(nights[0].wakeAt, '2026-12-12T06:30:00+10:00');
});

test('slash dates are read, and the wake is the time the person woke, not the recorded end', () => {
  // Awake from 06:00 to the 06:30 recorded end: 12 epochs asleep then 6 awake (code 4).
  const phase = '1'.repeat(12 * 7) + '4'.repeat(6);
  const row = {
    date: '2026/12/12',
    sleepStart: '2026-12-11T22:00:00+10:00',
    phaseWindowStart: '2026-12-11T22:00:00+10:00',
    phaseWindowEnd: '2026-12-12T06:30:00+10:00',
    sleepEnd: '2026-12-12T06:30:00+10:00',
    sleepPhase5Min: phase.padEnd(Math.round((8.5 * 60) / 5), '4'),
  };
  const [one] = regularityNights([row], '2026-12-12');
  assert.equal(one.date, '2026-12-12');
  const woke = new Date(one.wakeAt!).getTime();
  assert.ok(woke < new Date(row.sleepEnd).getTime(), 'earlier than the recorded end when the night ends awake');
});

test('the bedtime figure is the Sleep trends card’s own number: same helper, same source, same divisor', () => {
  const today = '2026-12-12';
  const beds = ['22:00', '23:30', '22:45', '00:15', '23:00', '21:30'];
  const rows = beds.map((bed, i) => night(`2026-12-${String(11 - i).padStart(2, '0')}`, bed, '06:30'));
  const view = regularity(regularityNights(rows, today), TZ);
  const card = computeSleepStartConsistency(rows.map((r) => r.sleepStart), TZ).sdMinutes;
  assert.ok(card !== null && view.bedSpread !== null);
  assert.equal(view.bedSpread, card);
});

test('with 5 or more nights the figure says how much the bedtime varies; fewer says so instead', () => {
  const today = '2026-12-12';
  const steady = ['11', '10', '09', '08', '07'].map((d, i) => night(`2026-12-${d}`, i % 2 ? '22:00' : '23:20', '06:30'));
  const view = regularity(regularityNights(steady, today), TZ);
  assert.equal(view.bedNights, 5);
  assert.match(bedLine(view), /^Your bedtime varies by about \d+ minutes\.$/);
  const few = regularity(regularityNights(steady.slice(0, 3), today), TZ);
  assert.equal(few.bedSpread, null);
  assert.match(bedLine(few), /Fewer than 5 nights/);
});

test('a night is spoken whole, and a missing time is "not recorded" rather than a dash (#4713)', async () => {
  const { nightLabel } = await import('../src/features/trials/data/sleep-regularity.ts');
  const full = night('2026-12-12', '23:10', '06:45');
  assert.equal(nightLabel({ date: '2026-12-12', bedAt: full.sleepStart, wakeAt: full.sleepEnd }, TZ), '12 Dec, bed 11:10 pm, woke 6:45 am');
  assert.equal(nightLabel({ date: '2026-12-12', bedAt: null, wakeAt: full.sleepEnd }, TZ), '12 Dec, bed not recorded, woke 6:45 am');
});
