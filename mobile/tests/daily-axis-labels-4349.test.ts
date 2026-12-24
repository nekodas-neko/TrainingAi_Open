// #4349: at 11 sp a weekday is about 23 dp wide and a fortnight gives each day about 21 dp, so a daily chart
// labels every other day. Made-up dates and numbers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { trendSeries } from '../src/features/health/data/training-view.ts';
import { drainChart } from '../src/features/devices/data/ring-battery.ts';

const day = (n: number) => shiftDateStr('2026-01-01', n - 1);

test('the 14-day training charts label every other day, ending on the newest', () => {
  const series = trendSeries(Array.from({ length: 14 }, (_, i) => ({ date: day(i + 1), v: 1 })), (d) => d.v)!;
  assert.deepEqual(series.axisLabels.map((label) => label !== ''), Array.from({ length: 14 }, (_, i) => i % 2 === 1));
  const panel = readFileSync(new URL('../src/features/health/components/TrainingPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /niceBounds\s+denseAxis/);
});

test('a ring drain chart never prints two month names within three days', () => {
  const starting = (first: number) => drainChart(Array.from({ length: 30 }, (_, i) => ({ day: day(first + i), drainPct: 1 }))).axisLabels;
  assert.deepEqual(starting(31).filter(Boolean), ['Feb', 'Mar']);
  assert.deepEqual(starting(20).filter(Boolean), ['Jan', 'Feb']);
});
