import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { z } from 'zod';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { trialById } from '../src/features/trials/registry.ts';
import {
  monthFigures,
  monthRecords,
  monthReviewFor,
  monthReviewSpec,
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

// #4625: volume and PRs for either month from the year review read, and the old-server fallback.
test('a month’s review read is asked for the whole calendar month, one key per month', () => {
  const spec = monthReviewSpec(NOV);
  assert.equal(spec.path, '/api/year-review');
  assert.deepEqual(spec.query, { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(monthReviewSpec(DEC).query, { from: '2026-12-01', to: '2026-12-31' }, 'the month so far also asks for its whole month');
});

test('only an answer that names this month is used: an older server’s year answer is dropped', () => {
  const answer = { totalVolumeKg: 4000, prCount: 2 };
  assert.deepEqual(monthReviewFor(NOV, { ...answer, window: { from: '2026-11-01', to: '2026-11-30' } }), answer);
  assert.equal(monthReviewFor(NOV, answer), null, 'no window echoed: the server ignored the month and sent the year');
  assert.equal(monthReviewFor(NOV, { ...answer, window: { from: '2026-12-01', to: '2026-12-31' } }), null, 'another month’s answer');
  assert.equal(monthReviewFor(NOV, null), null);
});

const base = {
  trainedDays: { '2026/11/03': ['Push'] },
  bodyRows: null,
  sleepNights: null,
  timezone: TZ,
};

test('with the server’s answer both months show volume and PRs; without it the wording is today’s', () => {
  const review = { totalVolumeKg: 12345.4, prCount: 3 };
  const withReview = monthRows(monthFigures({ ...base, window: NOV, records: null, review }));
  assert.deepEqual(
    withReview.filter((r) => r.key === 'volume' || r.key === 'prs').map((r) => [r.label, r.value]),
    [['Total volume', '12,345 kg'], ['Exercises with a new best', '3']],
  );
  const records = [{ exerciseName: 'Squat', achievedAt: '2026-12-12T01:00:00.000Z' }];
  const old = monthRows(monthFigures({ ...base, window: DEC, records, review: null }));
  assert.deepEqual(old.map((r) => r.label), ['Sessions', 'Longest streak', 'Exercises with a new best'].filter((l) => old.some((r) => r.label === l)));
  assert.ok(!old.some((r) => r.key === 'volume' || r.key === 'prs'));
  assert.ok(old.some((r) => r.label === 'Exercises with a new best'));
  const oldPrevious = monthRows(monthFigures({ ...base, window: NOV, records, review: null }));
  assert.ok(!oldPrevious.some((r) => r.key === 'records' || r.key === 'prs'), 'a finished month stays without a PR figure on an older server');
});

test('the share text carries volume and PRs when known', () => {
  const figures = monthFigures({ ...base, window: NOV, records: null, review: { totalVolumeKg: 9000, prCount: 1 } });
  assert.match(monthShareText(NOV, figures), /9,000 kg lifted, 1 exercise with a new best/);
});

test('turning the trial off forgets every saved month read, whichever month, and keeps the plain year read', () => {
  const views = TRIAL_VIEWS['your-month']().filter((v) => v.path === '/api/year-review');
  assert.equal(views.length, 1);
  const matches = views[0].queryMatches!;
  assert.ok(matches({ from: '2025-07-01', to: '2025-07-31' }), 'a month read saved long ago');
  assert.ok(matches({ from: '2031-01-01', to: '2031-01-31' }), 'a month read of a future month');
  assert.ok(!matches({}), 'the plain year read stays');
  assert.ok(!TRIAL_VIEWS['behaviour-insights']().some((v) => v.path === '/api/year-review'));
});

test('forgetting the trial removes saved month reads from 17 months ago and a future month, and keeps the year read', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => ({ totalVolumeKg: 1, prCount: 1 }),
    post: async () => ({}),
    put: async () => ({}),
  };
  const resources = new WorkoutResources(storage, connection);
  t.after(() => resources.cancel());
  const schema = z.object({ totalVolumeKg: z.number(), prCount: z.number() });
  const read = (query: Record<string, string>) =>
    resources.load({ path: '/api/year-review', query, ttl: 1_000, schema } as never);
  await read({ from: '2025-07-01', to: '2025-07-31' });
  await read({ from: '2031-01-01', to: '2031-01-31' });
  await read({});
  const saved = async () => (await storage.keys!('workout-resource.v1:')).filter((key) => key.includes('"/api/year-review"'));
  assert.equal((await saved()).length, 3);
  await forgetTrialViews(resources, 'your-month');
  const left = await saved();
  assert.equal(left.length, 1, 'only the plain year read is left');
  assert.ok(!left[0].includes('"from"'));
});
