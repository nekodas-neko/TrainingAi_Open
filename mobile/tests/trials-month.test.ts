import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { trialById } from '../src/features/trials/registry.ts';
import {
  monthFigures,
  monthRecords,
  monthRows,
  monthSessions,
  monthShareText,
  monthSleep,
  monthWeight,
  monthWindow,
} from '../src/features/trials/data/month-trial.ts';

// Made-up numbers. Sydney is UTC+11 in December and UTC+10 in November.
const TZ = 'Australia/Sydney';
const DEC = monthWindow('2026-12-12', 'current');
const NOV = monthWindow('2026-12-12', 'previous');

test('the trial is registered', () => {
  assert.equal(trialById('your-month')?.screen, 'more-trial-month');
});

test('the month window runs from the first local day to today, or to the last day of a finished month', () => {
  assert.deepEqual([DEC.first, DEC.last, DEC.through, DEC.name], ['2026-12-01', '2026-12-31', '2026-12-12', 'December']);
  assert.deepEqual([NOV.first, NOV.last, NOV.through, NOV.name], ['2026-11-01', '2026-11-30', '2026-11-30', 'November']);
});

test('January’s previous month is last year’s December; February knows its leap year', () => {
  const january = monthWindow('2027-01-05', 'previous');
  assert.deepEqual([january.first, january.last], ['2026-12-01', '2026-12-31']);
  assert.equal(monthWindow('2028-02-10', 'current').last, '2028-02-29');
  assert.equal(monthWindow('2027-02-10', 'current').last, '2027-02-28');
  assert.equal(monthWindow('2028-03-02', 'previous').last, '2028-02-29');
});

test('sessions count on the first and last local day of the month, and not the days beside it', () => {
  const days = {
    '2026/11/30': ['Push'],
    '2026/12/01': ['Pull'],
    '2026-12-12': ['Legs', 'Arms'],
    '2026/12/13': ['Push'],
  };
  const december = monthSessions(days, DEC);
  assert.equal(december.sessions, 3, 'the 1st and the 12th count; the 30 Nov and 13 Dec do not');
  assert.deepEqual(december.days, ['2026-12-01', '2026-12-12']);
  const november = monthSessions(days, NOV);
  assert.equal(november.sessions, 1);
  assert.equal(monthSessions({ '2026/12/05': [] }, DEC).sessions, 0, 'a day with no session name is not a session');
});

test('a record’s month is its local month, at the edges, in a non-UTC timezone', () => {
  const records = [
    { exerciseName: 'Bench Press', achievedAt: '2026-11-30T13:00:00.000Z' }, // 00:00 on 1 Dec in Sydney
    { exerciseName: 'Squat', achievedAt: '2026-11-30T12:59:00.000Z' }, // 23:59 on 30 Nov in Sydney
    { exerciseName: 'Deadlift', achievedAt: '2026-12-12T01:00:00.000Z' }, // midday today
    { exerciseName: 'Deadlift', achievedAt: '2026-12-12T02:00:00.000Z' },
    { exerciseName: 'Row', achievedAt: 'bad' },
  ];
  assert.equal(monthRecords(records, DEC, TZ), 2, 'two exercises, the deadlift once');
  assert.equal(monthRecords(records, NOV, TZ), null, 'a finished month is left off: a later best would hide its records');
});

test('weight change is the last weigh-in of the month against the first, and needs two days', () => {
  const rows = [
    { date: '2026-11-30', weightKg: 90 },
    { date: '2026-12-01', weightKg: 80 },
    { date: '2026-12-05', weightKg: null },
    { date: '2026-12-10', weightKg: 78.5 },
    { date: '2026-12-13', weightKg: 70 },
  ];
  assert.deepEqual(monthWeight(rows, DEC), { changeKg: -1.5, from: '2026-12-01', to: '2026-12-10' });
  assert.equal(monthWeight([{ date: '2026-12-01', weightKg: 80 }], DEC), null);
  assert.equal(monthWeight([], DEC), null);
});

test('average sleep is for the month so far, from finished nights only, and never for a finished month', () => {
  const nights = [
    { date: '2026-11-20', durationHours: 9 },
    { date: '2026-12-02', durationHours: 7 },
    { date: '2026-12-03', durationHours: 8 },
    { date: '2026-12-04', durationHours: 0 },
    { date: '2026-12-05', durationHours: null },
    { date: '2026-12-06', durationHours: 5, provisional: true },
  ];
  assert.deepEqual(monthSleep(nights, DEC), { hours: 7.5, nights: 2 });
  assert.equal(monthSleep([], DEC), null);
  const figures = monthFigures({ window: NOV, trainedDays: {}, bodyRows: null, sleepNights: nights, records: null, timezone: TZ });
  assert.equal(figures.sleep, null, 'the sleep read cannot speak for last month');
});

test('a partial night counts as a night but not in the hours, as Profile’s average does (#4627 review)', () => {
  const nights = [
    { date: '2026-12-02', durationHours: 8 },
    { date: '2026-12-03', durationHours: 7 },
    { date: '2026-12-04', durationHours: 2, recordingIncomplete: true },
    { date: '2026-12-05', durationHours: 3, partialNightAt: '2026-12-05T06:00:00Z' },
  ];
  assert.deepEqual(monthSleep(nights, DEC), { hours: 7.5, nights: 4 });
});

test('the longest streak allows the rest days the schedule allows, as Home counts (#4627 review)', () => {
  // A finished month, so no span runs on to today.
  const trainedDays = { '2026/11/02': ['A'], '2026/11/03': ['B'], '2026/11/09': ['A'], '2026/11/10': ['B'] };
  const base = { window: NOV, trainedDays, bodyRows: null, sleepNights: null, records: null, timezone: TZ };
  assert.equal(monthFigures(base).longestStreak, 2, 'five rest days break the default streak');
  assert.equal(monthFigures({ ...base, maxRestGap: 5 }).longestStreak, 9, 'a Mon and Tue schedule allows five');
  const screen = readFileSync(join(import.meta.dirname, '../src/features/trials/screens/YourMonthTrialScreen.tsx'), 'utf8');
  assert.match(screen, /maxRestGap: streakRestGapFor\(/);
});

test('a missing figure is left off, not shown as zero, and a failed read is not a zero either', () => {
  const figures = monthFigures({
    window: DEC,
    trainedDays: { '2026/12/02': ['Push'], '2026/12/03': ['Pull'], '2026/12/04': ['Legs'], '2026/12/10': ['Push'] },
    bodyRows: null,
    sleepNights: null,
    records: null,
    timezone: TZ,
  });
  assert.equal(figures.sessions, 4);
  assert.equal(figures.weight, null);
  assert.equal(figures.sleep, null);
  assert.equal(figures.records, null);
  assert.deepEqual(
    monthRows(figures).map((row) => row.key),
    ['sessions', 'streak'],
  );
  assert.equal(figures.longestStreak, 3, '2 to 4 Dec is three days; five rest days before the 10th break it');
});

test('the share text names the month, and carries only the figures that are there', () => {
  const full = monthFigures({
    window: DEC,
    trainedDays: { '2026/12/02': ['Push'], '2026/12/03': ['Pull'] },
    bodyRows: [
      { date: '2026-12-01', weightKg: 80 },
      { date: '2026-12-09', weightKg: 79.2 },
    ],
    sleepNights: [{ date: '2026-12-02', durationHours: 7.5 }],
    records: [{ exerciseName: 'Bench Press', achievedAt: '2026-12-03T01:00:00.000Z' }],
    timezone: TZ,
  });
  assert.equal(
    monthShareText(DEC, full),
    'December so far: 2 sessions, longest streak 2 days, 1 exercise with a new best, average sleep 7h 30m, weight −0.8 kg.',
  );
  const sparse = monthFigures({ window: NOV, trainedDays: { '2026/11/10': ['Push'] }, bodyRows: null, sleepNights: null, records: null, timezone: TZ });
  assert.equal(monthShareText(NOV, sparse), 'November: 1 session, longest streak 1 day.');
});

test('the screen reads through the gate and never reads a failed read as no days', () => {
  const screen = readFileSync(join(import.meta.dirname, '../src/features/trials/screens/YourMonthTrialScreen.tsx'), 'utf8');
  assert.match(screen, /bodyRows: body\.data\?\.measuredOverview \?\? null/);
  assert.match(screen, /Share\.share\(/);
  assert.doesNotMatch(screen, /from 'expo-sharing'|react-native-view-shot/, 'no new dependency for sharing');
});
