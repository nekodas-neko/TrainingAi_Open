import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bestStreakValue,
  memberSinceLabel,
  profileFigure,
} from '../src/features/settings/data/profile.ts';
import { METRIC_GROUPS, readingGroups, type MetricRow } from '@trainingai/shared/profile/measured-overview';
import { dexaCaption, rmrCaption } from '../src/features/health/data/clinical-lines.ts';

// #4347 item 6. Figures and dates on the profile screens set one way each.
test('Member since carries a four-digit year, so Dec 2026 is not read as 26 December', () => {
  assert.equal(memberSinceLabel('2026-12-05T02:00:00.000Z', 'Australia/Brisbane'), 'Dec 2026');
});

test('Best streak has its unit', () => {
  assert.equal(bestStreakValue(19), '19 days');
  assert.equal(bestStreakValue(1), '1 day');
  assert.equal(bestStreakValue(0), '0 days');
  assert.equal(bestStreakValue(undefined), '—');
});

test('the overview sets a figure like the details row: 18 %, not 18.0 %', () => {
  const rows: MetricRow[] = [
    { date: '2026-12-01', weightKg: 80, bodyFatPct: 18, restingHeartRate: 52.4, steps: 8123 },
    { date: '2026-12-03', weightKg: 79.46, bodyFatPct: 17.96 },
  ];
  const [body, vitals, movement] = readingGroups(rows, METRIC_GROUPS, profileFigure);
  assert.equal(body.readings.find((r) => r.label === 'Weight')?.value, '79.5 kg');
  assert.equal(body.readings.find((r) => r.label === 'Body fat')?.value, '18 %');
  assert.equal(body.readings.find((r) => r.label === 'Weight')?.asOf, '2026-12-03');
  assert.equal(vitals.readings[0].value, '52 bpm');
  assert.equal(movement.readings[0].value, '8,123');
});

test('Clinical shows a date as a date and a weight to one place', () => {
  assert.equal(
    rmrCaption({ measuredOn: '2026-11-23', ffmKgAtTest: 61.4567 }),
    'Measured 23 Nov · at 61.5 kg fat-free mass',
  );
  assert.equal(rmrCaption({ measuredOn: '2026-11-23', ffmKgAtTest: null }), 'Measured 23 Nov');
  assert.equal(dexaCaption({ scannedOn: '2026-11-02' }), 'Scanned 2 Nov');
});
