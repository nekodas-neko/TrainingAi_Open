// #5343. A limit worked out from a meal's rows carries a float tail, and typing the very number the
// sentence names must be accepted. Made-up rows.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { amountProblem } from '../src/shared/amount-problem.ts';

test('the smallest amount the sentence names is accepted', () => {
  // 0.01 × 7 / 0.01 is 7.000000000000001.
  const min = (0.01 * 7) / 0.01;
  assert.ok(min > 7);
  const limits = { min, max: 100, unit: 'portions' };
  assert.equal(amountProblem('7', limits), null);
  assert.equal(amountProblem('6.9', limits), 'The smallest amount is 7 portions.');
});
