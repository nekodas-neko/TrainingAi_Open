// #4417 row 3: with no heart-rate source at all, one card says so in place of the empty ones.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadIsEmpty } from '../src/features/health/data/body-view.ts';
import { renderBodyPanel, world } from './fixtures/body-panel-4417.ts';

test('one card stands in for the heart tiles, today’s heart rate and time in zones', async () => {
  world.noSource = true;
  const lines = await renderBodyPanel();
  assert.ok(lines.includes('No heart source'));
  for (const card of ['Heart tiles', 'Heart rate today', 'Time in zones']) assert.ok(!lines.includes(card), card);
  // These hide themselves while empty, so they come back with their first figure.
  for (const card of ['HRV baseline', 'Training load', 'HR recovery profile']) assert.ok(lines.includes(card), card);

  world.noSource = false;
  const usual = await renderBodyPanel();
  assert.ok(!usual.includes('No heart source'));
  for (const card of ['Heart tiles', 'Heart rate today', 'Time in zones']) assert.ok(usual.includes(card), card);
});

test('training load is empty only when the server answered with no figure', () => {
  assert.equal(loadIsEmpty(null), false);
  assert.equal(loadIsEmpty({ interpretation: 'baselining', acwr: null }), false);
  assert.equal(loadIsEmpty({ interpretation: 'optimal', acwr: 1.1 }), false);
  assert.equal(loadIsEmpty({ interpretation: 'insufficient_data', acwr: null }), true);
});
