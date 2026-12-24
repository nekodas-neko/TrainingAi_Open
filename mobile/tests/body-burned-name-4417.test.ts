// #4417 row 1: one figure is called "Burned", the day's total in Energy balance.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderBodyPanel } from './fixtures/body-panel-4417.ts';

test('the cardio tile is "Active burn", so "Burned" is not on the panel twice', async () => {
  const lines = await renderBodyPanel();
  assert.ok(lines.includes('Active burn'));
  assert.ok(!lines.includes('Burned'));
  assert.equal(lines[lines.indexOf('Active burn') + 1], 'From cardio today');
});
