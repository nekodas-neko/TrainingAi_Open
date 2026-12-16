import assert from 'node:assert/strict';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { bestTime, groupLines, minuteOfDay, timeOfDay, weekdayOf, CAUSE_LINE, TIME_LABEL } from '../src/features/trials/data/best-time.ts';
import type { LiftingSession } from '../src/features/trials/data/readiness-lifts.ts';

const TODAY = '2026-12-14'; // a Monday
const BRISBANE = 'Australia/Brisbane'; // UTC+10, no daylight saving
const NY = 'America/New_York';
const sess = (date: string, startedAt: string, strengthPct: number | null = 1, avgSetHr: number | null = null): LiftingSession => ({
  startedAt,
  date,
  readiness: null,
  strengthPct,
  avgSetHr,
});

test('the boundaries: 10:59 is morning, 11:00 midday, 15:59 midday, 16:00 evening', () => {
  assert.equal(timeOfDay(10 * 60 + 59), 'morning');
  assert.equal(timeOfDay(11 * 60), 'midday');
  assert.equal(timeOfDay(15 * 60 + 59), 'midday');
  assert.equal(timeOfDay(16 * 60), 'evening');
  assert.equal(timeOfDay(0), 'morning');
  assert.equal(timeOfDay(23 * 60 + 59), 'evening');
});

test('the clock is read in the person’s zone, never the device’s or UTC', () => {
  // 00:30 UTC on the 10th: 10:30 in Brisbane (morning), 19:30 on the 9th in New York (evening).
  assert.equal(minuteOfDay('2026-12-10T00:30:00Z', BRISBANE), 10 * 60 + 30);
  assert.equal(minuteOfDay('2026-12-10T00:30:00Z', NY), 19 * 60 + 30);
  assert.equal(minuteOfDay('not a time', BRISBANE), null);
  const at = [sess('2026-12-10', '2026-12-10T00:30:00Z')];
  assert.equal(bestTime(at, TODAY, BRISBANE).byTime.find((g) => g.group === 'morning')!.days, 1);
  assert.equal(bestTime(at, TODAY, NY).byTime.find((g) => g.group === 'evening')!.days, 1);
});

test('weekdays run Monday first by the local date', () => {
  assert.equal(weekdayOf('2026-12-14'), 'Monday');
  assert.equal(weekdayOf('2026-12-20'), 'Sunday');
  assert.equal(weekdayOf('2026-12-19'), 'Saturday');
  const r = bestTime([], TODAY, BRISBANE);
  assert.deepEqual(r.byWeekday.map((g) => g.group), ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
});

test('a group of 4 is withheld and one of 5 shows, by time of day and by weekday', () => {
  // Five morning sessions on five consecutive days, four evening ones.
  const morning = Array.from({ length: 5 }, (_, i) => sess(shiftDateStr(TODAY, -(i + 1)), `${shiftDateStr(TODAY, -(i + 1))}T00:30:00Z`, 5, 100));
  const evening = Array.from({ length: 4 }, (_, i) => sess(shiftDateStr(TODAY, -(i + 10)), `${shiftDateStr(TODAY, -(i + 10))}T08:30:00Z`, 9));
  const r = bestTime([...morning, ...evening], TODAY, BRISBANE);
  const m = r.byTime.find((g) => g.group === 'morning')!;
  const e = r.byTime.find((g) => g.group === 'evening')!;
  assert.equal(m.enough, true);
  assert.equal(m.metrics.strength.mean, 5);
  assert.equal(e.enough, false);
  assert.equal(e.metrics.strength.mean, null);
  assert.deepEqual(groupLines(TIME_LABEL.evening, e).lines, ['Not enough sessions yet: 4 of at least 5']);
  assert.equal(groupLines(TIME_LABEL.morning, m).label, 'Morning, before 11:00 am, 5 sessions. Lifts: 5% above your usual (5 sessions). Average set heart rate: 100 bpm (5 sessions).');
  assert.ok(r.byWeekday.every((g) => g.enough === false || g.days >= 5), 'no weekday is shown on fewer than 5');
  assert.equal(r.sessions, 9);
});

test('a short history and an empty one withhold every group', () => {
  const few = bestTime([sess('2026-12-10', '2026-12-10T00:30:00Z'), sess('2026-12-11', '2026-12-11T00:30:00Z')], TODAY, BRISBANE);
  assert.ok(few.byTime.every((g) => !g.enough) && few.byWeekday.every((g) => !g.enough));
  const none = bestTime([], TODAY, undefined);
  assert.equal(none.sessions, 0);
  assert.ok(none.byTime.every((g) => g.days === 0 && !g.enough));
});

test('a session outside the last 180 days or with an unreadable start is not counted', () => {
  const r = bestTime([sess(shiftDateStr(TODAY, -181), '2026-06-10T00:30:00Z'), sess('2026-12-10', 'garbage')], TODAY, BRISBANE);
  assert.equal(r.sessions, 0);
});

test('the screen says it shows what happened, not what causes it', () => {
  assert.equal(CAUSE_LINE, 'This shows what happened, not what causes it.');
});
