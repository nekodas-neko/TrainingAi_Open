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

// One phrase for "not enough".
import { notEnough, notEnoughInline } from '../src/features/trials/data/not-enough.ts';
import { withheldLine, withheldText } from '../src/features/trials/data/group-text.ts';
import { debtLine } from '../src/features/trials/data/sleep-debt.ts';
import { summaryLine } from '../src/features/trials/data/weekday-weekend.ts';
import { lookback } from '../src/features/trials/data/deload-lookback.ts';

test('"not enough" is one phrase with the count and the floor, capitalised alone and lower-case inside a line', () => {
  assert.equal(notEnough('days', 4, 7), 'Not enough days yet: 4 of at least 7');
  assert.equal(notEnough('nights', 6, 7, 'in the last 30'), 'Not enough nights yet: 6 of at least 7 in the last 30');
  assert.equal(notEnoughInline('sessions', 4, 5), 'not enough sessions yet: 4 of at least 5');
  assert.equal(withheldLine(3, 'days'), 'Not enough days yet: 3 of at least 5');
  assert.equal(withheldText(3, 'days'), 'not enough days yet: 3 of at least 5');
});

test('the Trials that said it their own way now use the phrase', () => {
  assert.equal(summaryLine([]), 'Not enough days yet: 0 of at least 4 in each group.');
  assert.equal(lookback({ sessions: [], programs: [] } as never, [], '2026-12-16').sentence, 'Not enough deloads yet: 0 of at least 3.');
  assert.equal(debtLine({ debtMinutes: null, nights: 2, window: 14 } as never), 'Not enough nights yet: 2 of at least 3 in the last 14.');
});
