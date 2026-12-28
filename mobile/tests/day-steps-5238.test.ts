// #5238: a typed step count waiting to sync is shown by the same rule the server applies, and the
// entry carries the devices' count it was typed against.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overlayBody, type HealthOperation } from '../src/features/health/data/HealthStore.ts';
import { bodySpec } from '../src/features/health/data/models.ts';

const date = '2026-10-10';
const body = (row: Record<string, unknown>) =>
  bodySpec(date).schema.parse({
    today: { date, ...row },
    recent: [{ date, ...row }],
    latestWeightKg: null,
    latestWeightDate: null,
    activeEnergyKcalToday: null,
  });
const typed = (steps: number, stepsDevice?: number, day = date) =>
  ({
    domain: 'body_metrics',
    date: day,
    payload: { steps, ...(stepsDevice === undefined ? {} : { stepsDevice }) },
    acknowledged: false,
    attempted: false,
  }) as unknown as HealthOperation;
const shown = (row: Record<string, unknown>, ...ops: HealthOperation[]) =>
  overlayBody(body(row), ops, date)!.today!.steps;
const device = (steps: number) => ({ steps, stepsSource: 'health_connect' });

test('a number typed above the devices never shows under a larger device count', () => {
  assert.equal(shown(device(5_000), typed(9_000, 5_000)), 9_000);
  assert.equal(shown(device(7_000), typed(6_000, 5_000)), 7_000);
});

test('a number typed below the devices is shown exactly', () => {
  assert.equal(shown(device(7_000), typed(4_000, 5_000)), 4_000);
});

test('a second edit is judged against the devices, not against the first', () => {
  assert.equal(shown(device(8_000), typed(3_000, 8_000), typed(3_100, 8_000)), 3_100);
  const mistyped = { steps: 90_000, stepsSource: 'manual', stepsDevice: 5_000 };
  assert.equal(shown(mistyped, typed(9_000, 5_000)), 9_000);
});

test('a finished day takes the typed number as it is', () => {
  const past = overlayBody(body(device(7_000)), [typed(6_000, 5_000, '2026-10-09')], date)!;
  assert.equal(past.recent.find((row) => row.date === '2026-10-09')!.steps, 6_000);
});
