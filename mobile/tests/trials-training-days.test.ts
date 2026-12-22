import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { trialById } from '../src/features/trials/registry.ts';
import { forgetTrialViews } from '../src/features/trials/data/trial-resources.ts';
import { defaultTrialState } from '../src/features/trials/data/trial-state.ts';
import { MIN_GROUP_N } from '@trainingai/shared/health/correlation';
import {
  HOW_DIFFERENT,
  dayLines,
  summaryLine,
  trainedDays,
  trainingDays,
  trainingLiftsSpec,
  type TrainingBodyRow,
} from '../src/features/trials/data/training-days.ts';
import type { WeekCountedDay, WeekNight } from '../src/features/trials/data/weekday-weekend.ts';

// Made-up figures. The 56 days ending yesterday are the window; the night and morning after day D sit on D+1.
const TODAY = '2026-12-14';
const days = Array.from({ length: 56 }, (_, i) => shiftDateStr(TODAY, -(56 - i)));
const trainingSet = new Set(days.filter((_, i) => i % 4 === 0)); // 14 training days, 42 rest days
const isTraining = (date: string) => trainingSet.has(date);
const lifts = [...trainingSet].map((date) => ({ date }));
const counted = (): WeekCountedDay[] => [
  ...days.map((date) => ({ date, isToday: false, calories: isTraining(date) ? 2600 : 2000, proteinG: isTraining(date) ? 160 : 120, foodLoggingComplete: true })),
  { date: TODAY, isToday: true, calories: 99999, proteinG: 99999, foodLoggingComplete: true },
];
// Readings dated the morning after a training day are the "after training" ones.
const afterTraining = (date: string) => isTraining(shiftDateStr(date, -1));
const body = (): TrainingBodyRow[] =>
  [...days, TODAY].map((date) => ({ date, steps: isTraining(date) ? 11000 : 6000, hrvMs: afterTraining(date) ? 60 : 75, restingHeartRate: afterTraining(date) ? 56 : 52 }));
const nights = (extra: Partial<WeekNight> = {}): WeekNight[] =>
  [...days, TODAY].map((date) => ({ date, durationHours: afterTraining(date) ? 8 : 7, ...extra }));

const group = (r: ReturnType<typeof trainingDays>, g: 'training' | 'rest') => r.groups.find((x) => x.group === g)!;

test('a full history splits 56 days into training and rest, and each figure carries its own days', () => {
  const r = trainingDays(TODAY, lifts, [], counted(), body(), nights());
  assert.equal(r.from, '2026-10-19');
  assert.equal(r.to, '2026-12-13');
  const t = group(r, 'training');
  const rest = group(r, 'rest');
  assert.equal(t.days, 14);
  assert.equal(rest.days, 42);
  assert.equal(t.metrics.calories.mean, 2600);
  assert.equal(rest.metrics.calories.mean, 2000);
  assert.equal(t.metrics.steps.mean, 11000);
  assert.equal(rest.metrics.protein.n, 42);
  assert.equal(r.sentence, 'Training days compared with rest days: +600 kcal, +40 g protein, +5,000 steps, +1 h sleep, −15 ms HRV, +4 bpm resting heart rate.');
});

test('sleep, HRV and resting heart rate are the night after and the next morning', () => {
  const r = trainingDays(TODAY, lifts, [], counted(), body(), nights());
  const t = group(r, 'training');
  assert.equal(t.metrics.sleep.mean, 480);
  assert.equal(t.metrics.hrv.mean, 60);
  assert.equal(t.metrics.rhr.mean, 56);
  // Yesterday's morning is today's row: a training yesterday still reads it.
  const only = trainingDays(TODAY, [{ date: shiftDateStr(TODAY, -1) }], [], [], [{ date: TODAY, hrvMs: 50 }], []);
  assert.equal(group(only, 'training').days, 1);
  assert.equal(group(only, 'training').metrics.hrv.n, 1);
});

test('a lift and a run on one day make one training day, and only a run counts from the activity log', () => {
  const day = shiftDateStr(TODAY, -3);
  const set = trainedDays([{ date: day }, { date: day.replace(/-/g, '/') }], [
    { date: day, activityType: 'run' },
    { date: shiftDateStr(TODAY, -4), activityType: 'walk' },
  ]);
  assert.deepEqual([...set], [day]);
});

test('a day with no lift and no run is a rest day, even with nothing else logged', () => {
  const r = trainingDays(TODAY, [], [], [], [], []);
  assert.equal(group(r, 'rest').days, 56);
  assert.equal(group(r, 'training').days, 0);
});

test('a calorie figure counts only on a day marked complete, and a partial or provisional night is left out', () => {
  const partial = counted().map((d) => (isTraining(d.date) ? { ...d, foodLoggingComplete: false } : d));
  const r = trainingDays(TODAY, lifts, [], partial, body(), nights({ provisional: true }));
  assert.equal(group(r, 'training').metrics.calories.n, 0);
  assert.equal(group(r, 'training').metrics.sleep.n, 0);
  assert.equal(group(r, 'rest').metrics.calories.n, 42);
});

test('a group under 5 days is withheld with its count, and the line says not enough days', () => {
  assert.equal(MIN_GROUP_N, 5);
  const few = lifts.slice(0, 4);
  const r = trainingDays(TODAY, few, [], counted(), body(), nights());
  const t = group(r, 'training');
  assert.equal(t.enough, false);
  assert.deepEqual(dayLines(t).lines, ['Not enough days yet: 4 of at least 5']);
  assert.equal(dayLines(t).label, 'Training days: Not enough days yet: 4 of at least 5.');
  assert.equal(r.sentence, 'Not enough days yet: 4 of at least 5 in each group.');
});

test('an empty history says not enough days for both groups and shows no number', () => {
  const r = trainingDays(TODAY, [], [], [], [], []);
  assert.equal(r.sentence, 'Not enough days yet: 0 of at least 5 in each group.');
  assert.deepEqual(dayLines(group(r, 'training')).lines, ['Not enough days yet: 0 of at least 5']);
  assert.equal(summaryLine(r.groups), r.sentence);
});

test('each line and the spoken label carry the group days and every figure its own count', () => {
  const r = trainingDays(TODAY, lifts, [], counted(), body(), nights());
  const t = dayLines(group(r, 'training'));
  assert.deepEqual(t.lines, [
    'Calories: 2,600 kcal (14 days)',
    'Protein: 160 g (14 days)',
    'Steps: 11,000 (14 days)',
    'Sleep that night: 8 h (14 days)',
    'Next-morning HRV: 60 ms (14 days)',
    'Next-morning resting heart rate: 56 bpm (14 days)',
  ]);
  assert.equal(t.label, `Training days, 14 days. ${t.lines.join('. ')}.`);
});

test('the lifting read is the shared 180-day read, held in memory only', () => {
  assert.equal(trainingLiftsSpec.path, '/api/trials/lifting-sessions');
  assert.equal(trainingLiftsSpec.query.days, '180');
  assert.equal(trainingLiftsSpec.cache(), false);
});

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the trial is in the hub, off until switched on, and says how it differs from weekday versus weekend', () => {
  const trial = trialById('training-days')!;
  assert.ok(trial);
  assert.equal(trial.screen, 'more-trial-training-days');
  assert.equal(defaultTrialState()['training-days'].on, false);
  assert.match(trial.sentence, /8 weeks/);
  assert.match(HOW_DIFFERENT, /not Weekday versus weekend/);
  assert.match(src('app/trial-screens.ts'), /'more-trial-training-days': \(\) =>/);
});

test('turning it off forgets its saved reads, but keeps one a trial still on reads', async () => {
  const forgotten: { path: string }[] = [];
  const resources = { forgetViews: async (views: typeof forgotten) => void forgotten.push(...views) } as never;
  await forgetTrialViews(resources, 'training-days', []);
  assert.deepEqual(
    forgotten.map((v) => v.path).sort(),
    ['/api/activity-logs', '/api/body-metadata', '/api/nutrition/counted-days', '/api/sleep-sessions'],
  );
  forgotten.length = 0;
  await forgetTrialViews(resources, 'training-days', ['weekday-weekend', 'race-times']);
  assert.deepEqual(forgotten.map((v) => v.path), [], 'every saved read is still another trial’s');
});

test('the screen reads through the gate, reads each figure with its label, and gives no advice', () => {
  const source = src('features/trials/screens/TrainingDaysTrialScreen.tsx');
  assert.match(source, /useTrialResource\(/);
  assert.match(source, /<TrialOff \/>/);
  assert.match(source, /Couldn’t load/);
  assert.match(source, /GroupCard/);
  assert.doesNotMatch(source, /you should|try to|recommend|aim for/i);
  assert.doesNotMatch(source, /fetch\(|\.post\(|\.put\(/);
});
