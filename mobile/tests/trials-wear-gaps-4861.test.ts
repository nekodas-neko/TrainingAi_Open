import assert from 'node:assert/strict';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import test from 'node:test';

import { WEAR_LINE_HOURS, dayText, summaryLines, wearView } from '../src/features/trials/data/wear-gaps.ts';

// #4861 item 1: Wear and gaps. Made-up dates and hours.  The screen is covered by trials-data-health-4612.
const TODAY = '2026-12-17';
const row = (date: string, wornHours: number | null, over: Record<string, unknown> = {}) => ({ date, wornHours, rhrBpm: 55, sleepScore: 80, ...over });

test('a full history: each of the 13 whole days with its hours, today left out, low wear only from the hours', () => {
  const rows = [row('2026-12-17', 3), row('2026-12-16', 22.5), row('2026-12-15', 9, { rhrBpm: null }), row('2026-12-14', 20)];
  const view = wearView(rows, TODAY);
  assert.equal(view.days.length, 13);
  assert.equal(view.days[0].date, '2026-12-16', 'newest first, and today (3 h so far) is not a day in it');
  assert.equal(view.days[12].date, '2026-12-04');
  assert.deepEqual(view.days.slice(0, 3).map((d) => [d.state, d.hours]), [['worn', 22.5], ['low', 9], ['worn', 20]]);
  assert.equal(dayText(view.days[0]), '22.5 h worn');
  assert.equal(dayText(view.days[1]), '9 h worn, low wear');
  assert.equal(view.low, 1);
  assert.equal(view.none, 10, 'a day with no row is no reading, not low wear');
  assert.equal(view.lowWithoutHr, 1);
  assert.equal(view.lowWithoutSleep, 0);
  assert.deepEqual(summaryLines(view), ['1 day under 18 h worn.', 'Of those, 1 has no resting heart rate and 0 have no sleep score.', '10 days with no reading.']);
});

test('rows built the way the trends route builds them (today-13 to today) leave no day of the window without its row (#4864 review)', () => {
  // The route answers 14 rows ending today; the Trial leaves today out, so every one of its 13 days has a row.
  const rows = Array.from({ length: 14 }, (_, back) => row(shiftDateStr(TODAY, -back), 20));
  const view = wearView(rows, TODAY);
  assert.equal(view.days.length, 13);
  assert.equal(view.none, 0, 'no day reads "no reading" when every row the route sends is worn');
  assert.ok(view.days.every((d) => d.state === 'worn'));
});

test('a day with no wear data is a gap: no row, a row with no hours, and a worn-hours field that is not a number', () => {
  const view = wearView([row('2026-12-16', null), { date: '2026-12-15' }, { date: '2026-12-14', wornHours: Number.NaN }, row('2026-12-13', 0)], TODAY);
  assert.deepEqual(view.days.slice(0, 4).map((d) => d.state), ['none', 'none', 'none', 'low']);
  assert.equal(dayText(view.days[0]), 'No reading');
  assert.equal(dayText(view.days[3]), '0 h worn, low wear', 'a recorded zero is a reading, never a gap');
});

test('a day at the limit is not low wear; just under it is', () => {
  const view = wearView([row('2026-12-16', WEAR_LINE_HOURS), row('2026-12-15', WEAR_LINE_HOURS - 0.1)], TODAY);
  assert.equal(view.days[0].state, 'worn');
  assert.equal(view.days[1].state, 'low');
  assert.equal(dayText(view.days[1]), '17.9 h worn, low wear');
});

test('13 days across a clock change are 13 distinct local dates, one reading each', () => {
  // Sydney moved its clocks forward on Sunday 4 Oct 2026; today is Sunday 11 Oct, so the window is 28 Sep to 10 Oct.
  const today = '2026-10-11';
  const rows = ['2026-10-10', '2026-10-09', '2026-10-08', '2026-10-07', '2026-10-06', '2026-10-05', '2026-10-04', '2026-10-03', '2026-10-02', '2026-10-01', '2026-09-30', '2026-09-29', '2026-09-28'].map((d, i) => row(d, 20 + (i % 3)));
  const view = wearView(rows, today);
  assert.deepEqual(view.days.map((d) => d.date), rows.map((r) => r.date));
  assert.equal(new Set(view.days.map((d) => d.date)).size, 13);
  assert.ok(view.days.every((d) => d.state === 'worn'));
  // A date written with slashes is read as the same day.
  assert.equal(wearView([row('2026/10/04', 21)], today).days.find((d) => d.date === '2026-10-04')!.state, 'worn');
});
