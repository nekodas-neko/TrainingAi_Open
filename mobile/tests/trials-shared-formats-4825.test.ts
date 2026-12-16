import assert from 'node:assert/strict';
import { test } from 'node:test';
import { windowText } from '../src/features/trials/data/friend-challenges.ts';
import { BOUNDARY_TEXT, TIME_LABEL } from '../src/features/trials/data/best-time.ts';
import { sideText, type Metric } from '../src/features/trials/data/weekday-weekend.ts';
import { formatDateDisplay, formatMinutesOfDay } from '@trainingai/shared/date-utils';

// #4825: one date form and one clock form across the Trials.
test('a challenge window reads through formatDateDisplay, not a hand-built locale call', () => {
  assert.equal(windowText('2026-12-12', '2026-12-18'), `${formatDateDisplay('2026-12-12', 'weekday-date')} – ${formatDateDisplay('2026-12-18', 'weekday-date')}`);
});

test('Best time names its cut-offs in the 12-hour form the rest of the app shows', () => {
  assert.equal(TIME_LABEL.morning, 'Morning, before 11:00 am');
  assert.equal(TIME_LABEL.midday, 'Midday, 11:00 am to 4:00 pm');
  assert.equal(TIME_LABEL.evening, 'Evening, from 4:00 pm');
  assert.equal(BOUNDARY_TEXT, 'morning before 11:00 am, midday 11:00 am to 4:00 pm, evening from 4:00 pm');
});

test('the Weekday versus weekend bedtime is a 12-hour clock time, through formatMinutesOfDay', () => {
  const side = (avg: number) => ({ avg, n: 40 });
  const bedtime = (avg: number) => ({ key: 'bedtime', weekday: side(avg), weekend: side(avg), diff: 0, enough: true }) as unknown as Metric;
  assert.equal(sideText(bedtime(690), 'weekday'), '11:30 pm (40 days)');
  assert.equal(sideText(bedtime(735), 'weekday'), '12:15 am (40 days)');
  assert.equal(formatMinutesOfDay(1440), '12:00 am');
});
