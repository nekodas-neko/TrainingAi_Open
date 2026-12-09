import assert from 'node:assert/strict';
import { test } from 'node:test';
import { timeInZoneRows } from '../src/features/health/data/zone-rows.ts';

const colors = ['#111111', '#222222', '#333333', '#444444', '#555555'];
const zones = [
  { id: 'z1', name: 'Zone 1', minBpm: 90, maxBpm: 110.4 },
  { id: 'z2', name: 'Zone 2', minBpm: 111, maxBpm: 130 },
  { id: 'z3', name: 'Zone 3', minBpm: 131, maxBpm: 150 },
  { id: 'z4', name: 'Zone 4', minBpm: 151, maxBpm: 170 },
  { id: 'z5', name: 'Zone 5', minBpm: 171, maxBpm: Infinity },
];

test('each zone row bar takes its own zone colour, in order', () => {
  const rows = timeInZoneRows(zones, [600, 1200, 0, 600, 600], colors);
  assert.deepEqual(rows.map((row) => row.color), colors);
});

test('zone rows keep their words, minutes and share of the total', () => {
  const rows = timeInZoneRows(zones, [600, 1200, 0, 600, 600], colors);
  assert.equal(rows[0].range, '90–110 bpm');
  assert.equal(rows[4].range, '171–max bpm');
  assert.equal(rows[1].minutes, 20);
  assert.equal(rows[1].fraction, 0.4);
  assert.equal(timeInZoneRows(zones, [0, 0, 0, 0, 0], colors)[0].fraction, 0);
});

test('a heart reading is printed with its unit, SpO2 the way its tile prints it', async () => {
  const { heartReadingText, HEART_READING } = await import('../src/features/health/data/body-view.ts');
  assert.equal(heartReadingText('restingHeartRate', 58.2), '58 bpm');
  assert.equal(heartReadingText('hrvMs', 65.4), '65 ms');
  assert.equal(heartReadingText('spo2Pct', 97.04), '97 %');
  assert.equal(HEART_READING.spo2Pct.decimals, 1);
});
