import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tickLabels, withAxisUnit } from '../src/shared/ui/chartScale.ts';

test('the unit is named once, after the top label (#4393)', () => {
  assert.deepEqual(withAxisUnit(tickLabels([0, 2000, 4000]), 'kg'), ['0', '2,000', '4,000 kg']);
});

test('no unit leaves the axis as it was (#4393)', () => {
  assert.deepEqual(withAxisUnit(['0', '5', '10']), ['0', '5', '10']);
  assert.deepEqual(withAxisUnit([], 'kg'), []);
});
