// #4394 row 7: the movement bar is as wide as the share printed beside it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { movementRows } from '../src/features/health/data/training-view.ts';

test('47% of the sets is a bar 47% wide, and an empty window draws nothing', () => {
  const { rows } = movementRows([
    { muscle: 'chest', sets: 47 },
    { muscle: 'lats', sets: 30 },
    { muscle: 'quads', sets: 23 },
  ]);
  const push = rows.find((row) => row.key === 'push')!;
  assert.equal(push.percent, '47%');
  assert.equal(push.fraction, 0.47);
  assert.equal(rows.reduce((sum, row) => sum + row.fraction, 0), 1);
  assert.ok(movementRows([]).rows.every((row) => row.fraction === 0));
});

test('the caption says what the share is of', () => {
  const panel = readFileSync(new URL('../src/features/health/components/TrainingPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /Last 60 days · share of your weighted sets/);
});
