import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detailRingLabel } from '../src/features/health/data/detail-ring-label.ts';

// #4345 item 5: the ring's label is the title alone, short enough not to be cut under the ring.
test('the ring label is the screen title, not "<title> Score"', () => {
  for (const title of ['Sleep', 'Readiness', 'Activity']) assert.equal(detailRingLabel(title), title);
});
