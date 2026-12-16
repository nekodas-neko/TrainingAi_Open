import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';
import { TRIALS } from '../src/features/trials/registry.ts';
import { switchOffNoteFor } from '../src/features/trials/data/trial-switch.ts';
import {
  BEDTIME_MIN_NIGHTS,
  bedtimePlan,
  notEnoughText,
  parseBedtime,
  sleepMedians,
  wakeTimeExists,
  WAKE_SKIPPED_TEXT,
} from '../src/features/trials/data/bedtime-plan.ts';

const TZ = 'Australia/Brisbane';
const TODAY = '2026-12-16';
const day = (back: number) => shiftDateStr(TODAY, -back);
// Nine counted nights: median 7.2 h and 14 min to fall asleep.
const HOURS = [6.5, 6.9, 7.0, 7.2, 7.2, 7.2, 7.4, 7.8, 8.0];
const LATENCY_MIN = [5, 10, 12, 14, 14, 14, 20, 25, 30];
const nights = (count = 9) =>
  HOURS.slice(0, count).map((durationHours, i) => ({ date: day(i), durationHours, onsetLatencySec: LATENCY_MIN[i] * 60 }));

test('a full history: the median hours and time to fall asleep, counted back from a wake time before midnight', () => {
  const medians = sleepMedians(nights(), TODAY);
  assert.equal(medians.enough, true);
  assert.equal(medians.medianHours, 7.2);
  assert.equal(medians.medianLatencyMin, 14);
  const plan = bedtimePlan('06:30', medians, TODAY, TZ)!;
  assert.equal(plan.asleepText, '11:18 pm');
  assert.equal(plan.lightsOutText, '11:04 pm');
  assert.equal(plan.lightsOutDay, 'tonight');
  assert.equal(
    plan.line,
    'To wake at 6:30 am with your usual 7.2 h of sleep and 14 min to fall asleep: lights out about 11:04 pm, asleep by about 11:18 pm.',
  );
  assert.match(plan.label, /Based on the median of your last 9 nights\.$/, 'TalkBack hears the sentence and what it rests on together');
  assert.doesNotMatch(JSON.stringify(plan).toLowerCase(), /should|try to|aim|recommend|target|ideal/, 'no advice and no target');
});

test('a wake time that puts bedtime after midnight says so', () => {
  const medians = sleepMedians(nights(), TODAY);
  const plan = bedtimePlan('08:00', medians, TODAY, TZ)!;
  assert.equal(plan.asleepText, '12:48 am');
  assert.equal(plan.lightsOutText, '12:34 am');
  assert.equal(plan.lightsOutDay, 'after midnight');
  assert.equal(plan.asleepDay, 'after midnight');
  assert.match(plan.line, /lights out about 12:34 am \(after midnight\), asleep by about 12:48 am \(after midnight\)\./);
  // Lights out before midnight but asleep after it: each time carries its own day.
  const edge = bedtimePlan('07:05', medians, TODAY, TZ)!;
  assert.equal(edge.lightsOutText, '11:39 pm');
  assert.equal(edge.lightsOutDay, 'tonight');
  const split = bedtimePlan('07:20', medians, TODAY, TZ)!;
  assert.equal(split.lightsOutText, '11:54 pm');
  assert.equal(split.lightsOutDay, 'tonight');
  assert.equal(split.asleepText, '12:08 am');
  assert.equal(split.asleepDay, 'after midnight');
  assert.match(split.line, /lights out about 11:54 pm, asleep by about 12:08 am \(after midnight\)\./);
  assert.equal(bedtimePlan('07:30', medians, TODAY, TZ)!.lightsOutDay, 'after midnight');
});

test('fewer than 7 nights gives no time, and says how many there are', () => {
  const medians = sleepMedians(nights(6), TODAY);
  assert.equal(medians.nights, 6);
  assert.equal(medians.enough, false);
  assert.equal(medians.medianHours, null);
  assert.equal(bedtimePlan('06:30', medians, TODAY, TZ), null);
  assert.equal(notEnoughText(medians), `Not enough nights: 6 of at least ${BEDTIME_MIN_NIGHTS} nights with sleep recorded in the last 30.`);
  assert.equal(sleepMedians([], TODAY).nights, 0);
  assert.equal(notEnoughText(sleepMedians(nights(), TODAY)), null);
  // Nights with no time to fall asleep cannot give the second median.
  const noLatency = nights().map((n) => ({ ...n, onsetLatencySec: null }));
  const medians2 = sleepMedians(noLatency, TODAY);
  assert.equal(medians2.enough, false);
  assert.match(notEnoughText(medians2)!, /0 of at least 7 nights with a time to fall asleep/);
});

test('a night is counted by the rules the other night Trials use', () => {
  const rows = [
    ...nights(),
    { date: day(3), durationHours: 3, onsetLatencySec: 60 }, // second row for a date already counted
    { date: day(40), durationHours: 3, onsetLatencySec: 60 }, // outside the 30 nights
    { date: day(11), durationHours: 2, partialNightAt: '2026-12-05T01:00:00Z' }, // marked partial
    { date: day(12), durationHours: 2, recordingIncomplete: true },
    { date: day(13), durationHours: 2, provisional: true },
    { date: day(14), durationHours: 0 },
    { date: day(15), durationHours: null },
  ];
  assert.equal(sleepMedians(rows, TODAY).nights, 9);
  assert.equal(sleepMedians(rows, TODAY).medianHours, 7.2);
  const slashed = nights().map((n) => ({ ...n, date: n.date.replace(/-/g, '/') }));
  assert.equal(sleepMedians(slashed, TODAY).nights, 9, 'a date is read with either separator');
});

test('the wake time on the phone is read back, and a damaged value is nothing', () => {
  assert.deepEqual(parseBedtime(JSON.stringify({ wake: '06:30' })), { wake: '06:30' });
  assert.deepEqual(parseBedtime(JSON.stringify({ wake: '25:99' })), { wake: null });
  assert.deepEqual(parseBedtime('not json'), { wake: null });
  assert.deepEqual(parseBedtime(null), { wake: null });
});

test('it is in the hub, forgets only its views, and keeps the wake time when switched off', () => {
  const trial = TRIALS.find((t) => t.id === 'bedtime-plan');
  assert.ok(trial);
  assert.deepEqual(TRIAL_VIEWS['bedtime-plan'](), []);
  assert.match(switchOffNoteFor('bedtime-plan'), /keeps your wake time/);
  const source = readFileSync(new URL('../src/features/trials/data/bedtime-plan.ts', import.meta.url), 'utf8');
  assert.match(source, /median\(hours\)/, 'the median is the shared one');
  assert.doesNotMatch(source, /toLocale|toISOString\(\)\.slice/, 'times go through formatTimeOfDay');
});

test('a wake time the clocks skip is named, not shown as a missing time', () => {
  const sydney = 'Australia/Sydney'; // clocks go forward 2:00 -> 3:00 on 2026-10-04
  const rows = HOURS.map((durationHours, i) => ({ date: shiftDateStr('2026-10-03', -i), durationHours, onsetLatencySec: LATENCY_MIN[i] * 60 }));
  const medians = sleepMedians(rows, '2026-10-03');
  assert.equal(medians.enough, true);
  assert.notEqual(bedtimePlan('03:30', medians, '2026-10-03', sydney), null, 'a real time on the same day is counted back');
  assert.equal(wakeTimeExists('02:30', '2026-10-03', sydney), false);
  assert.equal(bedtimePlan('02:30', medians, '2026-10-03', sydney), null);
  assert.equal(wakeTimeExists('03:30', '2026-10-03', sydney), true);
  assert.equal(wakeTimeExists('02:30', '2026-10-10', sydney), true);
  assert.equal(wakeTimeExists(null, '2026-10-03', sydney), true, 'no time typed is not a skipped time');
  assert.match(WAKE_SKIPPED_TEXT, /does not exist/);
  const screen = readFileSync(new URL('../src/features/trials/screens/BedtimePlanTrialScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /WAKE_SKIPPED_TEXT/);
});
