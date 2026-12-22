import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import {
  BEHAVIOURS,
  MORNING_METRICS,
  behavioursFor,
  metricsFor,
  trialRows,
  NOT_INCLUDED_WITH_DAYS,
  behaviourDaysSpec,
  NOT_INCLUDED,
  SAYS,
  behaviourRows,
  comparisonLines,
  dayNumbers,
} from '../src/features/trials/data/behaviour-trial.ts';
import { TRIALS, trialById } from '../src/features/trials/registry.ts';
import { TRIAL_VIEWS } from '../src/features/trials/data/trial-resources.ts';

const TODAY = '2026-12-12';
const day = (offset: number) => shiftDateStr(TODAY, offset);
const source = (path: string) => readFileSync(join(import.meta.dirname, '../src/features/trials', path), 'utf8');

/** Forty-two made-up days: steps alternate high and low, and the morning after a high day reads 4 bpm lower. */
function rows(overrides: Record<number, Record<string, unknown>> = {}) {
  const out: { date: string; [field: string]: unknown }[] = [];
  for (let offset = -41; offset <= 0; offset++) {
    const high = offset % 2 === 0;
    out.push({
      date: day(offset),
      // No two days tie, so the median falls between the high days and the low ones.
      steps: (high ? 12000 : 4000) + offset,
      waterMl: null,
      protein: 0,
      // The reading dated this day follows the previous day's behaviour.
      restingHeartRate: (offset - 1) % 2 === 0 ? 56 : 60,
      hrvMs: 70,
      ...overrides[offset],
    });
  }
  return out;
}

test('two trials are registered, off by default, and say what they do in one sentence', () => {
  for (const id of ['behaviour-insights', 'self-experiments']) {
    const trial = trialById(id);
    assert.ok(trial, id);
    assert.ok(trial.sentence.endsWith('.'));
    assert.ok(TRIALS.some((entry) => entry.id === id));
    assert.ok(id in TRIAL_VIEWS);
  }
});

test('a behaviour with enough days shows both averages, the difference and the counts', () => {
  const [steps] = behaviourRows(rows(), 'rhr', TODAY);
  assert.equal(steps.key, 'steps');
  assert.equal(steps.enough, true);
  // Today's own morning has not happened, so the 20 high days before it are "with" and the 21 low ones "without".
  assert.deepEqual(steps.lines, [
    { label: 'With', text: '56.0 bpm · 20 days' },
    { label: 'Without', text: '60.0 bpm · 21 days' },
    { label: 'Difference', text: '−4.0 bpm' },
  ]);
  assert.match(steps.headline, /^−4\.0 bpm with vs without$/);
  assert.match(steps.rule, /above your usual \(middle\) amount/);
});

test('a behaviour with fewer than five days on a side shows the counts and no numbers', () => {
  const sparse = rows();
  // Keep only four high-step days' readings after them.
  for (const row of sparse) row.restingHeartRate = null;
  for (const offset of [-10, -8, -6, -4]) sparse.find((row) => row.date === day(offset + 1))!.restingHeartRate = 56;
  for (const offset of [-9, -7, -5, -3, -1]) sparse.find((row) => row.date === day(offset + 1))!.restingHeartRate = 60;
  const [steps] = behaviourRows(sparse, 'rhr', TODAY);
  assert.equal(steps.enough, false);
  assert.equal(steps.headline, 'Not enough days yet: 4 of at least 5 on each side');
  assert.deepEqual(steps.lines, []);
});

test('a day with nothing logged is skipped, never counted as zero', () => {
  assert.deepEqual(dayNumbers([{ date: day(0), steps: 0, waterMl: null, protein: 80 }], 'steps'), [{ date: day(0), value: null }]);
  assert.deepEqual(dayNumbers([{ date: day(0), steps: 0, waterMl: null, protein: 80 }], 'protein'), [{ date: day(0), value: 80 }]);
  // The water and protein behaviours have nothing logged here: no median, so no row of numbers.
  const [, water, protein] = behaviourRows(rows(), 'rhr', TODAY);
  for (const row of [water, protein]) {
    assert.equal(row.enough, false);
    assert.equal(row.headline, 'Not enough days yet: 0 of at least 5 on each side');
    assert.match(row.rule, /^No (water|protein) logged in the last 90 days\.$/);
  }
});

test('the metric picker changes the reading, and HRV is read from its own field', () => {
  const different = rows();
  for (const row of different) row.hrvMs = (row.date as string) > day(-20) ? 80 : 70;
  const [hrv] = behaviourRows(different, 'hrv', TODAY);
  assert.equal(hrv.enough, true);
  assert.match(hrv.lines[0].text, /ms · /);
  // Without the days read (an older server, or before it answers) only the body rows' choices are offered.
  assert.deepEqual(metricsFor(false).map((metric) => metric.key), ['rhr', 'hrv']);
  assert.deepEqual(behavioursFor(false).map((behaviour) => behaviour.key), ['steps', 'water', 'protein']);
  assert.deepEqual(MORNING_METRICS.map((metric) => metric.key), ['rhr', 'hrv', 'readiness', 'sleepScore']);
  assert.deepEqual(
    BEHAVIOURS.map((behaviour) => behaviour.key),
    ['steps', 'water', 'protein', 'lateMeal', 'hydrationAnswer', 'sat', 'supplements'],
  );
});

test('the wording says association, not proof, changes nothing, and what is left out', () => {
  assert.match(SAYS, /association, not proof/i);
  assert.match(SAYS, /changes nothing in your plan or your scores/);
  assert.match(NOT_INCLUDED, /Check-in answers, supplements, alcohol, caffeine and meal times/);
  assert.match(source('screens/BehaviourInsightsTrialScreen.tsx'), /\{SAYS\}/);
  assert.match(source('screens/SelfExperimentTrialScreen.tsx'), /\{SAYS\}/);
});

test('comparison text is the same wording in both trials', () => {
  const enough = comparisonLines(
    { enough: true, withCount: 14, withoutCount: 13, withMean: 55.5, withoutMean: 58, difference: -2.5 },
    'bpm',
    { with: 'During', without: 'Before' },
  );
  assert.equal(enough.headline, '−2.5 bpm during vs before');
  assert.deepEqual(enough.lines, [
    { label: 'During', text: '55.5 bpm · 14 days' },
    { label: 'Before', text: '58.0 bpm · 13 days' },
    { label: 'Difference', text: '−2.5 bpm' },
  ]);
  assert.equal(
    comparisonLines({ enough: false, withCount: 1, withoutCount: 0 }, 'bpm', { with: 'During', without: 'Before' }).headline,
    'Not enough days yet: 0 of at least 5 on each side',
  );
});

test('turning off a trial that reads the year of body rows removes that saved view', () => {
  for (const id of ['behaviour-insights', 'self-experiments', 'tape-measurements'] as const) {
    const views = TRIAL_VIEWS[id]();
    assert.equal(views[0].path, '/api/body-metadata', id);
    assert.equal(views[0].query?.overview, '1');
  }
  // The two behaviour trials also forget the 90 days of check-ins, supplements and scores; tape does not read it.
  for (const id of ['behaviour-insights', 'self-experiments'] as const) {
    assert.deepEqual(TRIAL_VIEWS[id]().slice(1), [{ path: '/api/behaviour-days', query: { days: '90' } }], id);
  }
  assert.equal(TRIAL_VIEWS['tape-measurements']().length, 1);
});

// #4616: the days read lays check-ins, supplements and scores beside the body rows.
test('the days read adds its behaviours and readings, joined to the body rows by local day', () => {
  const body = rows();
  const days = Array.from({ length: 90 }, (_, index) => ({
    date: day(-index),
    lateHeavyMeal: index % 2 ? 4 : 2,
    hydration: null,
    barelyMoved: null,
    supplementsTaken: index % 3,
    readinessScore: index < 45 ? 80 : 70,
    sleepScore: 75,
  }));
  const merged = trialRows(body, days)!;
  assert.equal(merged.find((row) => row.date === day(0))?.readinessScore, 80);
  assert.equal(merged.find((row) => row.date === day(0))?.steps !== undefined, true, 'body fields are kept');
  const withDays = behaviourRows(merged, 'readiness', TODAY, true);
  assert.equal(withDays.length, 7);
  const meal = withDays.find((row) => row.key === 'lateMeal')!;
  assert.equal(meal.enough, true);
  assert.match(meal.rule, /out of 5/);
  assert.equal(behaviourRows(merged, 'readiness', TODAY, false).length, 3, 'without the read, the three body behaviours only');
  assert.match(NOT_INCLUDED_WITH_DAYS, /Mood logs, alcohol, caffeine and meal times/);
  assert.equal(trialRows(null, days), null, 'a failed body read stays a failure');
  assert.equal(trialRows(body, null)!.length, body.length);
  assert.equal(trialRows([], [{ date: day(0), sleepScore: 70 }])![0].date, day(0), 'a day only the days read holds still counts');
});

test('the days read is one saved view with no date in its key, held within the local day', () => {
  assert.deepEqual([behaviourDaysSpec.path, behaviourDaysSpec.query], ['/api/behaviour-days', { days: '90' }]);
  assert.equal(behaviourDaysSpec.holdWithinDay, true);
  assert.equal(behaviourDaysSpec.schema.safeParse({ days: [{ date: '2026-12-01', sleepScore: null }] }).success, true);
});

test('when the days read failed, the screen shows its error with Retry instead of the "not in what the phone reads" caption', () => {
  const screen = readFileSync(join(import.meta.dirname, '../src/features/trials/screens/BehaviourInsightsTrialScreen.tsx'), 'utf8');
  assert.match(screen, /const daysFailed = !days\.data && !!days\.error/);
  assert.match(screen, /daysFailed \? \(\s*<ReadFailedCard[\s\S]*message=\{days\.error/);
  assert.match(screen, /onRetry=\{days\.refresh\}/);
});

test('Retry on a failed readings card refreshes the body rows and the days read (#4713)', async () => {
  const { refreshAll } = await import('../src/features/trials/data/refresh-all.ts');
  const called: string[] = [];
  refreshAll({ refresh: () => called.push('state') }, { refresh: () => called.push('days') })();
  assert.deepEqual(called, ['state', 'days']);
});

test('copy says "usual (middle) amount", "out of 5", and the HRV chip carries a spoken gloss (#4713)', async () => {
  const { BEHAVIOURS, MORNING_METRICS, metricOption } = await import('../src/features/trials/data/behaviour-trial.ts');
  assert.ok(BEHAVIOURS.every((entry) => !(entry.unit as string).startsWith('of ')));
  const hrv = metricOption(MORNING_METRICS.find((entry) => entry.key === 'hrv')!);
  assert.equal(hrv.accessibilityHint, 'HRV (beat-to-beat variation)');
  assert.equal(metricOption(MORNING_METRICS[0]).accessibilityHint, undefined);
});

test('the days read carries the morning check-in (#4879): keeps the morning answers and flags, and accepts a server that sends none', () => {
  const withMorning = behaviourDaysSpec.schema.parse({
    days: [{ date: '2026-10-09', perceivedRecovery: 2, perceivedRecoveryTouched: true, illnessContext: 'alcohol', hasMorningCheckin: true }],
});
  assert.equal(withMorning.days[0].perceivedRecovery, 2);
  assert.equal(withMorning.days[0].perceivedRecoveryTouched, true);
  assert.equal(withMorning.days[0].illnessContext, 'alcohol');
  const older = behaviourDaysSpec.schema.parse({ days: [{ date: '2026-10-09' }] });
  assert.equal(older.days[0].perceivedRecoveryTouched, undefined);
  const odd = behaviourDaysSpec.schema.parse({ days: [{ date: '2026-10-09', illnessContext: 'unknown-tag' }] });
  assert.equal(odd.days[0].illnessContext, null);
});
