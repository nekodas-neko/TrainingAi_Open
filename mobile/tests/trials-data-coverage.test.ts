import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import { TRIAL_VIEWS, forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { trialById } from '../src/features/trials/registry.ts';
import { COVERAGE_DAYS, coverage, coverageRange, needLine, type CoverageReads } from '../src/features/trials/data/coverage.ts';
import type { WeekCountedDay } from '../src/features/trials/data/weekday-weekend.ts';

// Made-up days. The 30 days end yesterday.
const TODAY = '2026-12-14';
const days = Array.from({ length: 40 }, (_, i) => shiftDateStr(TODAY, -(40 - i))); // 40 days ending yesterday
const inWindow = (date: string) => date.replace(/\//g, '-') >= coverageRange(TODAY).from && date.replace(/\//g, '-') <= coverageRange(TODAY).to;
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

const full = (): CoverageReads => ({
  counted: [
    ...days.map((date) => ({ date, isToday: false, calories: 2000, proteinG: 100, foodLoggingComplete: true })),
    { date: TODAY, isToday: true, calories: 1, proteinG: 1, foodLoggingComplete: true },
  ] as WeekCountedDay[],
  body: [...days, TODAY].map((date) => ({ date: date.replace(/-/g, '/'), weightKg: 80 })),
  nights: days.map((date) => ({ date, durationHours: 7 })),
  checkins: days.map((date) => ({ date, lateHeavyMeal: 2, hydration: null, barelyMoved: null, supplementsTaken: 0, readinessScore: null, sleepScore: null })),
  lifts: days.filter((_, i) => i % 2 === 0).map((date) => ({ date, avgSetHr: 120 })),
});
const empty = (): CoverageReads => ({ counted: [], body: [], nights: [], checkins: [], lifts: [] });
const row = (rows: ReturnType<typeof coverage>, key: string) => rows.find((r) => r.key === key)!;

test('the window is the 30 days ending yesterday, today left out', () => {
  assert.deepEqual(coverageRange(TODAY), { from: '2026-11-14', to: '2026-12-13' });
  assert.equal(COVERAGE_DAYS, 30);
});

test('a full history counts 30 of 30 for the day-based inputs, with the days a bar fills to the whole', () => {
  const rows = coverage(TODAY, full());
  for (const key of ['food', 'weighIn', 'sleep', 'checkin']) {
    assert.equal(row(rows, key).text, '30 of 30 days', key);
    assert.equal(row(rows, key).share, 1);
  }
});

test('heart rate on lifting sessions is counted out of the lifting days, not out of 30', () => {
  const rows = coverage(TODAY, full());
  const lifting = full().lifts.filter((s) => inWindow(s.date)).length;
  assert.equal(row(rows, 'liftHr').text, `${lifting} of ${lifting} lifting days`);
  const some = full();
  some.lifts = some.lifts.map((s, i) => (i % 2 === 0 ? { ...s, avgSetHr: null } : s));
  const r = row(coverage(TODAY, some), 'liftHr');
  assert.ok(r.count < r.of && r.of === lifting);
  assert.equal(coverage(TODAY, empty()).find((x) => x.key === 'liftHr')!.share, 0, 'no lifting days gives an empty bar, not a division by zero');
});

test('each input counts by the rule the Trial that reads it uses', () => {
  const reads = full();
  reads.counted = reads.counted.map((d, i) => (i % 3 === 0 ? { ...d, foodLoggingComplete: false } : d));
  reads.nights = reads.nights.map((n, i) => (i % 5 === 0 ? { ...n, provisional: true } : n));
  reads.body = reads.body.map((b, i) => (i % 4 === 0 ? { ...b, weightKg: 0 } : b));
  reads.checkins = reads.checkins.map((c, i) => (i % 2 === 0 ? { ...c, lateHeavyMeal: null } : c));
  const rows = coverage(TODAY, reads);
  const keep = (list: readonly { date: string }[], pass: (i: number) => boolean) => list.filter((d, i) => inWindow(d.date) && pass(i)).length;
  assert.equal(row(rows, 'food').count, keep(reads.counted, (i) => i % 3 !== 0));
  assert.equal(row(rows, 'sleep').count, keep(reads.nights, (i) => i % 5 !== 0));
  assert.equal(row(rows, 'weighIn').count, keep(reads.body, (i) => i % 4 !== 0));
  assert.equal(row(rows, 'checkin').count, keep(reads.checkins, (i) => i % 2 !== 0));
});

test('a partial night, a day outside the window, and a repeated date count once or not at all', () => {
  const reads = empty();
  reads.nights = [
    { date: '2026-12-10', durationHours: 7 },
    { date: '2026-12-10', durationHours: 6 },
    { date: '2026-12-09', durationHours: 5, partialNightAt: '2026-12-09T03:00:00Z' },
    { date: '2026-10-01', durationHours: 8 },
    { date: '2026-12-14', durationHours: 8 },
  ];
  assert.equal(row(coverage(TODAY, reads), 'sleep').count, 1);
});

test('an empty history reads 0 of 30 with empty bars, and every Trial it feeds is under its floor', () => {
  const rows = coverage(TODAY, empty());
  for (const r of rows.filter((x) => x.key !== 'liftHr')) {
    assert.equal(r.text, '0 of 30 days');
    assert.equal(r.share, 0);
    assert.ok(r.lines.every((l) => l.endsWith('under the floor.')), r.key);
  }
});

test('a short history shows its true count and which Trials still have the days they need', () => {
  const reads = full();
  reads.counted = reads.counted.slice(-8); // 7 days ending yesterday, plus today
  const food = row(coverage(TODAY, reads), 'food');
  assert.equal(food.text, '7 of 30 days');
  assert.deepEqual(food.lines, ['Training days versus rest days needs 5 days: has 7 days.', 'Weekday versus weekend needs 5 days: has 7 days.']);
  assert.equal(MIN_GROUP_N, 5);
  reads.counted = reads.counted.slice(-4);
  assert.match(row(coverage(TODAY, reads), 'food').lines[0], /needs 5 days: has 3 days, under the floor\.$/);
});

test('the floor line says one day in the singular, and the spoken label carries the label, the count and every line', () => {
  assert.equal(needLine({ trial: 'X', floor: 5 }, 1), 'X needs 5 days: has 1 day, under the floor.');
  const r = row(coverage(TODAY, full()), 'food');
  assert.equal(r.spoken, `Food logging marked complete: 30 of 30 days. ${r.lines.join(' ')}`);
});

test('the trial is in the hub, off until switched on, reads nothing new, and forgets only the views no other trial on still reads', async () => {
  const trial = trialById('data-coverage')!;
  assert.equal(trial.screen, 'more-trial-data-coverage');
  assert.equal(defaultTrialState()['data-coverage'].on, false);
  assert.match(src('app/App.tsx'), /case 'more-trial-data-coverage':/);
  const forgotten: { path: string }[] = [];
  const resources = { forgetViews: async (views: typeof forgotten) => void forgotten.push(...views) } as never;
  await forgetTrialViews(resources, 'data-coverage', []);
  assert.deepEqual(forgotten.map((v) => v.path).sort(), ['/api/behaviour-days', '/api/body-metadata', '/api/nutrition/counted-days', '/api/sleep-sessions']);
  forgotten.length = 0;
  await forgetTrialViews(resources, 'data-coverage', ['weekday-weekend', 'behaviour-insights']);
  assert.deepEqual(forgotten, []);
  assert.equal(TRIAL_VIEWS['data-coverage']().length, 4);
});

test('the screen reads through the gate, draws every bar in one colour, and says what it does not count', () => {
  const source = src('features/trials/screens/DataCoverageTrialScreen.tsx');
  assert.match(source, /useTrialResource\(/);
  assert.match(source, /accessibilityLabel=\{row\.spoken\}/);
  assert.match(source, /<TrialOff \/>/);
  assert.match(source, /Couldn’t load/);
  assert.match(source, /<ProgressBar value=\{row\.share\} \/>/, 'no colour is chosen from the count');
  assert.doesNotMatch(source, /colors\.(danger|warning|success)|tones\./);
  assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(/);
  assert.match(src('features/trials/data/coverage.ts'), /Not counted here: the morning check-in, rated sets and how a session felt/);
});
