import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heartDetailTiles, restingHeartRate } from '../src/features/health/data/heart-detail.ts';
import { homeScoreChips } from '../src/features/home/data/score-chips.ts';

// #4345 item 1: the screen Home's "Resting HR" chip opens shows the figure the chip showed.
test('the resting tile carries the figure the Home chip shows', () => {
  const data = { restingHrLastNight: 52, restingHr: 55, hrCurrent: null };
  const chip = homeScoreChips(data, [], '2026-01-05').find((c) => c.key === 'heart');
  assert.equal(chip?.value, 52);
  assert.equal(restingHeartRate(data), 52);
  const { tiles } = heartDetailTiles(data);
  assert.deepEqual(tiles[0], { label: 'Resting', value: 52 });
});

test('with no live reading the block says so once, in a muted line', () => {
  const { gapText } = heartDetailTiles({ restingHr: 55 });
  assert.equal(gapText, 'No heart-rate readings yet today');
});

test('with live readings there is no gap line and no resting tile unless there is a resting figure', () => {
  const { tiles, gapText } = heartDetailTiles({ hrCurrent: 70, hrMin: 50, hrAvg: 65, hrMax: 120 });
  assert.equal(gapText, null);
  assert.deepEqual(tiles.map((t) => t.label), ['Current', 'Min', 'Average', 'Max']);
});
