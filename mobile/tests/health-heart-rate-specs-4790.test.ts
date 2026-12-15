import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { healthDaySpec } from '../src/features/health/data/models.ts';
import { daySessionsSpec } from '../src/features/workouts/data/models.ts';
import { healthViewSpecs } from '../src/features/health/data/pull-refresh.ts';

// #4790 item 2.4: the heart-rate detail waits for, and refreshes, the reads it draws. It draws the
// readiness, trends, profile, heart-rate and stress reads and the day's workout sessions (the bands
// on the heart-rate card), and never the day payload, so it must not wait on that.
const today = '2026-01-14';
const paths = (view: Parameters<typeof healthViewSpecs>[0]) =>
  healthViewSpecs(view, today).map((spec) => spec.path);

test('the heart-rate view reads the workout sessions its card draws and not the day payload', () => {
  const list = paths('heart-rate');
  assert.ok(list.includes(daySessionsSpec(today).path), 'the workout bands are read up front');
  assert.ok(!list.includes(healthDaySpec(today).path), 'the day payload is not');
});

test('the Day screen still reads the day payload', () => {
  const src = readFileSync(new URL('../src/features/health/screens/HealthDayScreen.tsx', import.meta.url), 'utf8');
  assert.match(src, /useWorkoutResource\(healthDaySpec\(date\)\)/);
});

test('nothing the heart-rate detail screen renders reads the day payload', () => {
  const dir = '../src/features/health/';
  for (const file of ['screens/HealthDetailScreen.tsx', 'components/HrDayCard.tsx']) {
    const src = readFileSync(new URL(`${dir}${file}`, import.meta.url), 'utf8');
    assert.ok(!src.includes('healthDaySpec'), `${file} does not read healthDaySpec`);
  }
});
