import assert from 'node:assert/strict';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import {
  MIN_DELOADS,
  compareDeload,
  deloadWeeks,
  kindText,
  liftText,
  lookback,
  vitalText,
  type BodyRow,
  type LookbackData,
} from '../src/features/trials/data/deload-lookback.ts';

// Made-up sessions. Four finished deload weeks, each starting on a Monday; today is 14 Dec.
const TODAY = '2026-12-14';
const STARTS = ['2026-08-10', '2026-09-07', '2026-10-05', '2026-11-02'];
const sess = (date: string, deload: boolean, early = false) => ({ date, deload, early });
const lift = (date: string, estimated1rm: number, exerciseName = 'Back Squat') => ({ date, exerciseName, estimated1rm });
const at = (start: string, offset: number) => shiftDateStr(start, offset);
// A squat 100 kg in the week before each deload and 5 kg more each time two weeks after (105, 110, 115), except the last: 95.
// The windows of neighbouring deloads overlap, so the figures climb to keep each comparison one-sided.
function data(): LookbackData {
  return {
    sessions: STARTS.flatMap((s, i) => [sess(s, true, i === 1), sess(at(s, 6), true, i === 1), sess(at(s, -7), false), sess(at(s, 14), false)]),
    lifts: STARTS.flatMap((s, i) => [lift(at(s, -7), 100), lift(at(s, 14), i === 3 ? 95 : 105 + 5 * i)]),
  };
}

test('consecutive deload sessions make one week, planned or early, newest first, and a week still running is left out', () => {
  const weeks = deloadWeeks(data().sessions, TODAY);
  assert.deepEqual(weeks.map((w) => w.start), [...STARTS].reverse());
  assert.equal(weeks[3].end, '2026-08-16');
  assert.deepEqual(weeks.map((w) => kindText(w)), ['Planned deload', 'Planned deload', 'Early deload', 'Planned deload']);
  const running = [...data().sessions, sess('2026-12-10', true)];
  assert.equal(deloadWeeks(running, TODAY).length, 4, 'a deload that has not finished its 7 days is not a past deload');
  assert.equal(deloadWeeks([sess('2026-10-01', false)], TODAY).length, 0);
});

test('one deload runs at most 21 days from its first session: a 3-week chain is one deload, a 4-week chain is two (#4737)', () => {
  const start = '2026-03-02';
  const chain = (weeks: number) => Array.from({ length: weeks + 1 }, (_, i) => sess(at(start, i * 7), true));
  const three = deloadWeeks(chain(3), TODAY);
  assert.equal(three.length, 1);
  assert.deepEqual([three[0].start, three[0].end], [start, at(start, 21)]);
  const four = deloadWeeks(chain(4), TODAY);
  assert.deepEqual(four.map((w) => [w.start, w.end]), [[at(start, 28), at(start, 28)], [start, at(start, 21)]]);
});

test('fewer than 3 deloads says not enough yet and shows nothing else', () => {
  assert.equal(MIN_DELOADS, 3);
  const two = { sessions: data().sessions.filter((s) => s.date < '2026-10-01'), lifts: data().lifts };
  const r = lookback(two, [], TODAY);
  assert.equal(r.enough, false);
  assert.equal(r.count, 2);
  assert.equal(r.sentence, 'Not enough deloads yet: 2 of at least 3.');
  assert.deepEqual(r.comparisons, []);
  assert.equal(lookback(data(), [], TODAY).enough, true);
});

test('the sentence counts the deloads after which more lifts rose than fell', () => {
  const r = lookback(data(), [], TODAY);
  assert.equal(r.compared, 4);
  assert.equal(r.higherCount, 3);
  assert.equal(r.sentence, 'After 3 of 4 deloads your main lifts were higher.');
});

test('the windows are 14 days either side: day 14 is in, day 15 is out, and a zero estimate or a non-main lift is not a row', () => {
  const start = STARTS[0];
  const base = { sessions: data().sessions, lifts: [] as LookbackData['lifts'] };
  const c = compareDeload(deloadWeeks(base.sessions, TODAY)[3], {
    ...base,
    lifts: [
      lift(at(start, -14), 90), // the first day of the before window
      lift(at(start, -15), 200), // outside it
      lift(at(start, -3), 0), // no estimate
      lift(at(start, 7 + 13), 92), // day 14 of the after window (end + 14)
      lift(at(start, 7 + 14), 300), // outside
      lift(at(start, 8), 50, 'Leg Curl'), // not a main lift
    ],
  }, [], TODAY);
  assert.equal(c.lifts.length, 1);
  assert.deepEqual([c.lifts[0].before, c.lifts[0].after, c.lifts[0].logsBefore, c.lifts[0].logsAfter], [90, 92, 1, 1]);
});

test('a lift needs a log on both sides, equal figures are neither higher nor lower, and the best of several is used', () => {
  const start = STARTS[0];
  const deload = deloadWeeks(data().sessions, TODAY)[3];
  const c = compareDeload(deload, {
    sessions: data().sessions,
    lifts: [
      lift(at(start, -9), 100), lift(at(start, -4), 110), // squat before: best 110 of 2
      lift(at(start, 15), 110), // squat after: 110, equal
      lift(at(start, -5), 70, 'Barbell Bench Press'), // bench: only before
      lift(at(start, 16), 62, 'Barbell Row'), // row: only after
    ],
  }, [], TODAY);
  assert.deepEqual(c.lifts.map((l) => l.lift), ['squat']);
  assert.deepEqual([c.higher, c.lower], [0, 0]);
  assert.equal(c.lifts[0].logsBefore, 2);
  assert.equal(lookback({ ...data(), lifts: [lift(at(start, -9), 100), lift(at(start, 15), 110)] }, [], TODAY).sentence, 'Only 1 of 4 deloads have the same lift logged in the 2 weeks before and after.');
});

test('resting heart rate and HRV average the days in each window, with the days behind them', () => {
  const start = STARTS[3];
  const rows: BodyRow[] = [
    { date: at(start, -14).replace(/-/g, '/'), restingHeartRate: 52, hrvMs: 60 },
    { date: at(start, -1), restingHeartRate: 54, hrvMs: null },
    { date: at(start, -15), restingHeartRate: 90, hrvMs: 10 }, // outside
    { date: at(start, 3), restingHeartRate: 99, hrvMs: 1 }, // inside the deload week itself
    { date: at(start, 7), restingHeartRate: 50, hrvMs: 66 },
    { date: at(start, 8), restingHeartRate: 0, hrvMs: 0 }, // no reading
  ];
  const c = compareDeload(deloadWeeks(data().sessions, TODAY)[0], data(), rows, TODAY);
  assert.deepEqual(c.rhr, { before: 53, after: 50, daysBefore: 2, daysAfter: 1 });
  assert.deepEqual(c.hrv, { before: 60, after: 66, daysBefore: 1, daysAfter: 1 });
  assert.equal(vitalText(c.rhr, 'bpm'), '53 bpm before (2 days), 50 bpm after (1 day)');
  assert.equal(vitalText({ before: null, after: 4, daysBefore: 0, daysAfter: 2 }, 'ms'), 'no readings before, 4 ms after (2 days)');
});

test('a deload whose 14 days after are not over has no comparison yet', () => {
  const sessions = [...data().sessions, sess('2026-11-30', true)]; // week 30 Nov to 6 Dec; after window to 20 Dec
  const c = compareDeload(deloadWeeks(sessions, TODAY)[0], { ...data(), sessions }, [{ date: '2026-12-08', restingHeartRate: 50 }], TODAY);
  assert.equal(c.complete, false);
  assert.deepEqual(c.lifts, []);
  assert.equal(c.rhr.after, null);
  assert.equal(lookback({ ...data(), sessions }, [], TODAY).compared, 4);
});

test('a longer deload is one deload: sessions 7 days or fewer apart merge, and the windows sit outside the whole run', () => {
  const two = [sess('2026-09-07', true), sess('2026-09-09', true), sess('2026-09-14', true), sess('2026-09-16', true)];
  const weeks = deloadWeeks(two, TODAY);
  assert.equal(weeks.length, 1);
  assert.deepEqual([weeks[0].start, weeks[0].end], ['2026-09-07', '2026-09-16']);
  // 8 days apart is two deloads.
  assert.equal(deloadWeeks([sess('2026-09-07', true), sess('2026-09-15', true)], TODAY).length, 2);
  const c = compareDeload(weeks[0], {
    sessions: two,
    lifts: [lift('2026-08-24', 100), lift('2026-08-23', 300), lift('2026-09-17', 105), lift('2026-09-30', 106), lift('2026-10-01', 400)],
  }, [], TODAY);
  assert.deepEqual([c.lifts[0].before, c.lifts[0].after], [100, 106]);
});

test('with no deload comparable the sentence does not say "0 of"', () => {
  const r = lookback({ sessions: data().sessions, lifts: [] }, [], TODAY);
  assert.equal(r.sentence, 'None of your deloads has the same lift logged before and after.');
});

test('a lift line carries its counts', () => {
  assert.equal(
    liftText({ lift: 'squat', label: 'Squat', exerciseName: 'Back Squat', before: 100, after: 105, logsBefore: 3, logsAfter: 1 }, '100 kg', '105 kg'),
    'Squat: 100 kg before (3 logs), 105 kg after (1 log)',
  );
});

test('a deload logged only early in its week still counts its whole week: the after window starts on day 8', () => {
  const sessions = [sess('2026-09-07', true)]; // one deload session, on the Monday
  const rows = [
    { date: '2026-09-10', restingHeartRate: 40 }, // day 4 of the deload week: neither before nor after
    { date: '2026-09-14', restingHeartRate: 50 }, // day 8: the first day after
  ];
  const c = compareDeload(deloadWeeks(sessions, TODAY)[0], { ...data(), sessions }, rows, TODAY);
  assert.deepEqual([c.rhr.after, c.rhr.daysAfter], [50, 1]);
});
