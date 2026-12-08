import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { weeklyZoneBars, zoneLegend } from '../src/features/activities/data/cardio-view.ts';

const colors = ['#111', '#222', '#333', '#444', '#555'];

test('the zone chart has a key naming each zone, and says its unit', () => {
  const legend = zoneLegend(colors);
  assert.equal(legend.length, 6);
  assert.deepEqual(legend.slice(0, 5).map((item) => 'color' in item ? item.color : ''), colors);
  assert.ok(legend.slice(0, 5).every((item) => item.label.length > 0 && !/^Z\d$/.test(item.label)));
  assert.equal(legend[5].label, 'Minutes');
});

test('week labels read as dates, not "11-23"', () => {
  const [bar] = weeklyZoneBars([{ weekStart: '2026-11-23', seconds: [60, 120, 0, 0, 0] }], colors);
  assert.match(bar.label, /23/);
  assert.match(bar.label, /Nov/);
  assert.equal(bar.segments[1].value, 2);
});

test('no trend chart builds its labels with a raw slice', () => {
  for (const path of [
    '../src/features/activities/components/CardioTrends.tsx',
    '../src/features/health/components/ProgressPanel.tsx',
  ]) {
    assert.doesNotMatch(readFileSync(new URL(path, import.meta.url), 'utf8'), /\.(date|weekStart)\.slice\(5\)/);
  }
});
