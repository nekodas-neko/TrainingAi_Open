import assert from 'node:assert/strict';
import { formatDateDisplay } from '@trainingai/shared/date-utils';
import { test } from 'node:test';
import {
  acwrZoneLabel,
  hrvBaselineBand,
  latestReading,
  readingCount,
  signedRate,
  nightHrv,
  sleepChips,
  sleepTimeRange,
  sleepTrendAt,
  sleepWokeEnd,
  titleCaseWords,
  waterGoalText,
  dateAxis,
  todayNonWearSec,
  weightPaceLine,
  wornSeconds,
} from '../src/features/health/data/body-view.ts';
import { bodySchema, sleepSchema } from '../src/features/health/data/models.ts';
import { ouraStatsSpec, ringBatterySpec } from '../src/features/health/data/body-models.ts';

const night = (extra: Record<string, unknown> = {}) =>
  sleepSchema.parse({ date: '2026-10-17', ...extra });
const body = (date: string, extra: Record<string, unknown> = {}) =>
  bodySchema.parse({ date, ...extra });

test('a fitted rate that rounds to minus zero prints +0, as the current app does', () => {
  assert.equal(signedRate(-0), '+0');
  assert.equal(signedRate(0), '+0');
  assert.equal(signedRate(-0.4), '-0.4');
  assert.equal(signedRate(0.3), '+0.3');
});

test('the sleep range starts at the raw bedtime and ends at the time you woke', () => {
  const row = night({
    sleepStart: '2026-10-16T12:00:00.000Z',
    sleepEnd: '2026-10-16T20:07:00.000Z',
    phaseWindowStart: '2026-10-16T12:00:00.000Z',
    phaseWindowEnd: '2026-10-16T20:03:00.000Z',
    sleepPhase5Min: '4' + '2'.repeat(96),
  });
  // UTC+10: 22:00 to 06:03. A night that ends asleep ends at the recorded wake, not the padded sleepEnd.
  assert.equal(
    sleepTimeRange(row, 'Australia/Brisbane')?.replace(/\s/g, ' '),
    '10:00 pm – 6:03 am',
  );
  // Twenty minutes lying awake before the window closes: the range ends where the sleep did (06:05 local), not at the window's 06:23.
  const inBed = night({
    sleepStart: '2026-10-16T12:00:00.000Z',
    sleepEnd: '2026-10-16T20:23:00.000Z',
    phaseWindowStart: '2026-10-16T12:00:00.000Z',
    phaseWindowEnd: '2026-10-16T20:23:00.000Z',
    sleepPhase5Min: '4' + '2'.repeat(96) + '4444',
  });
  assert.equal(sleepWokeEnd(inBed), '2026-10-16T20:05:00.000Z');
  assert.equal(sleepTimeRange(night(), 'Australia/Brisbane'), null);
  assert.equal(sleepTimeRange(undefined, 'Australia/Brisbane'), null);
});

test('sleep chips cover every vital and hide a zero Awake', () => {
  const chips = sleepChips(
    night({
      deepSleepHours: 1.5,
      remSleepHours: 1.25,
      lightSleepHours: 4,
      awakHours: 0,
      efficiency: 91,
      onsetLatencySec: 780,
      overnightHrvMs: 64,
      lowestHeartRate: 48,
      respiratoryRate: 14.26,
    }),
  );
  assert.deepEqual(
    chips.stages.map((c) => c.key),
    ['deep', 'rem', 'light'],
  );
  assert.deepEqual(
    chips.vitals.map((c) => c.label),
    ['91% eff', '↓ 13m onset', 'HRV (overnight) 64 ms', 'Lowest HR 48 bpm', '14.3 /min'],
  );
  const some = sleepChips(night({ awakHours: 0.5 }));
  assert.deepEqual(
    some.stages.map((c) => c.key),
    ['awake'],
  );
  assert.deepEqual(sleepChips(night()).vitals, []);
});

test('the weight pace line grades the weekly rate against the goal', () => {
  assert.deepEqual(weightPaceLine(90, 80, -0.5), { text: 'On track · -0.5 kg/wk over 14 days', cue: 'good' });
  assert.equal(weightPaceLine(90, 80, -0.1)?.text, 'Slower than ideal pace · -0.1 kg/wk over 14 days');
  assert.equal(weightPaceLine(90, 80, -1.4)?.cue, 'watch');
  assert.deepEqual(weightPaceLine(90, 80, 0.3), {
    text: 'Trending away from goal · +0.3 kg/wk over 14 days',
    cue: 'bad',
  });
  assert.equal(weightPaceLine(80, 80, -0.5), null);
  assert.equal(weightPaceLine(90, null, -0.5), null);
  assert.equal(weightPaceLine(90, 80, null), null);
});

test('the HRV card is green and High above baseline, amber then red below it', () => {
  assert.deepEqual(hrvBaselineBand(5), { label: 'High', cue: 'good' });
  assert.deepEqual(hrvBaselineBand(0), { label: 'High', cue: 'good' });
  assert.deepEqual(hrvBaselineBand(-6), { label: 'Moderate', cue: 'watch' });
  assert.deepEqual(hrvBaselineBand(-20), { label: 'Low', cue: 'bad' });
});

test('the training load zone wording matches the current app', () => {
  assert.equal(acwrZoneLabel('optimal'), 'Optimal zone');
  assert.equal(acwrZoneLabel('very_high'), 'Overreaching risk');
  assert.equal(acwrZoneLabel('baselining'), null);
  assert.equal(acwrZoneLabel(undefined), null);
});

test('a heart tile shows the newest reading and a date only when it is not today', () => {
  const rows = [
    body('2026-10-15', { restingHeartRate: 55, hrvMs: 70 }),
    body('2026-10-17', { restingHeartRate: 52 }),
    body('2026-10-16', { hrvMs: 66 }),
  ];
  assert.deepEqual(latestReading(rows, 'restingHeartRate', '2026-10-17'), {
    value: 52,
    staleDate: null,
  });
  assert.deepEqual(latestReading(rows, 'hrvMs', '2026-10-17'), {
    value: 66,
    staleDate: '2026-10-16',
  });
  assert.equal(latestReading(rows, 'spo2Pct', '2026-10-17'), null);
});

test('a fortnight axis dates the first point and each Monday, repeats nothing and never crowds (#4416)', () => {
  // 4 October 2026 is a Sunday, so the Monday is the 5th, one point after the first.
  const dates = Array.from({ length: 14 }, (_, i) => `2026-10-${String(4 + i).padStart(2, '0')}`);
  const axis = dateAxis(dates);
  assert.equal(axis.length, dates.length);
  const shown = axis.filter((label) => label !== '');
  assert.ok(shown.length <= 8);
  assert.equal(new Set(shown).size, shown.length);
  assert.equal(axis[0], formatDateDisplay('2026-10-04', 'short'));
  // The Monday right after the first point would touch it, so it stays blank; the next one is dated.
  assert.equal(axis[1], '');
  assert.equal(axis[8], formatDateDisplay('2026-10-12', 'short'));
  // No two labels sit closer than three points.
  const at = axis.flatMap((label, i) => (label ? [i] : []));
  at.slice(1).forEach((i, k) => assert.ok(i - at[k] >= 3));
});

test('a fortnight that starts on a Monday dates that Monday once, then the next', () => {
  const dates = Array.from({ length: 14 }, (_, i) => `2026-10-${String(5 + i).padStart(2, '0')}`);
  const axis = dateAxis(dates);
  assert.deepEqual(
    axis.flatMap((label, i) => (label ? [i] : [])),
    [0, 7],
  );
  assert.deepEqual(dateAxis([]), []);
});

test('time worn is the elapsed day less non-wear time and never negative', () => {
  assert.equal(wornSeconds(3600, 36000), 32400);
  assert.equal(wornSeconds(40000, 36000), 0);
  assert.equal(wornSeconds(null, 36000), null);
});

test("today's non-wear reads the generic wear field, and the older field only when it is absent (#3699)", () => {
  const spec = ouraStatsSpec('2026-10-17');
  // A server with the generic field: it wins, even over a differing raw row.
  assert.equal(
    todayNonWearSec(spec.schema.parse({ connected: true, wear: { nonWearSec: 300, source: 'x' }, daily: { nonWearTimeSec: 999 } })),
    300,
  );
  // The generic field says no wear today: no fallback to the raw row.
  assert.equal(todayNonWearSec(spec.schema.parse({ connected: true, wear: null, daily: null })), null);
  // Production 1.518.0 sends no `wear` key: fall back to the raw row's field.
  assert.equal(todayNonWearSec(spec.schema.parse({ connected: true, daily: { nonWearTimeSec: 120 } })), 120);
  assert.equal(todayNonWearSec(spec.schema.parse({ connected: true, daily: null })), null);
});

test('wording helpers', () => {
  assert.equal(readingCount(1), 'From 1 reading');
  assert.equal(readingCount(7), 'From 7 readings');
  assert.equal(waterGoalText(2500), 'Goal: 2.5 L');
  assert.equal(waterGoalText(800), 'Goal: 800 ml');
  assert.equal(waterGoalText(0), null);
  assert.equal(waterGoalText(null), null);
  assert.equal(titleCaseWords('lower back'), 'Lower Back');
  assert.equal(titleCaseWords('mild'), 'Mild');
});

test('the ring resources accept the server payloads', () => {
  assert.equal(
    ouraStatsSpec('2026-10-17').schema.parse({ connected: false, daily: null }).connected,
    false,
  );
  assert.equal(
    ouraStatsSpec('2026-10-17').schema.parse({
      connected: true,
      daily: { nonWearTimeSec: 120, extra: 1 },
    }).daily?.nonWearTimeSec,
    120,
  );
  assert.equal(ringBatterySpec.schema.parse({ latest: null }).latest, null);
  assert.equal(
    ringBatterySpec.schema.parse({
      latest: { percent: 71, charging: null, tsMs: 1, ageMinutes: 4 },
    }).latest?.percent,
    71,
  );
});

test('the wake trend plots the time you woke and the bedtime trend the raw bedtime (#3426)', () => {
  const inBed = night({
    sleepStart: '2026-10-16T12:00:00.000Z',
    sleepEnd: '2026-10-16T20:23:00.000Z',
    phaseWindowStart: '2026-10-16T12:00:00.000Z',
    phaseWindowEnd: '2026-10-16T20:23:00.000Z',
    sleepPhase5Min: '4' + '2'.repeat(96) + '4444',
  });
  assert.equal(sleepTrendAt(inBed, 'wake'), '2026-10-16T20:05:00.000Z');
  assert.equal(sleepTrendAt(inBed, 'bedtime'), '2026-10-16T12:00:00.000Z');
});

test("the sleep night's HRV is the stored night HRV; the source's average is labelled as the source's (#4254)", () => {
  // Stored 54 (the HRV card's number) beside the source's own 61: the chip says 54 and never 61.
  const both = night({ overnightHrvMs: 54, averageHrvMs: 61 });
  assert.deepEqual(nightHrv(both), { ms: 54, label: 'HRV (overnight)' });
  assert.deepEqual(
    sleepChips(both).vitals.map((c) => c.label),
    ['HRV (overnight) 54 ms'],
  );
  // No stored value: the source's average still shows, but under its own name.
  const only = night({ overnightHrvMs: null, averageHrvMs: 61 });
  assert.deepEqual(nightHrv(only), { ms: 61, label: 'HRV (source average)' });
  assert.deepEqual(
    sleepChips(only).vitals.map((c) => c.label),
    ['HRV (source average) 61 ms'],
  );
  assert.equal(nightHrv(night()), null);
});

test('a gain goal is not "reached" below its target, and the gap reads either way (#4328)', async () => {
  const { goalGapText, goalRemaining } = await import('@trainingai/shared/health/long-term-goal-progress');
  const gain = goalRemaining(80, 85, 70);
  assert.equal(gain.reached, false);
  assert.equal(goalGapText(gain, ' kg'), '↑ 5 kg to go');
  assert.equal(goalGapText(goalRemaining(90, 85, 100), ' kg'), '↓ 5 kg to go');
});

test('a rising resting heart rate is bad news, a rising step count good (#4328)', async () => {
  const { trendCue } = await import('@trainingai/shared/health/trend-delta');
  assert.equal(trendCue('up', true), 'bad');
  assert.equal(trendCue('up'), 'good');
});
