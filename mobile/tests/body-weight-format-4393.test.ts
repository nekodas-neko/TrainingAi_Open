import assert from 'node:assert/strict';
import { test } from 'node:test';
import { goalPairText, weightCaption } from '../src/features/health/data/body-view.ts';

// metricValue keeps up to one place (as the figure above does), so a whole number stays whole; what
// the raw print got wrong was an unrounded float.
test('both ends of a goal line go through metricValue, as the figure above does (#4393)', () => {
  assert.equal(goalPairText(82.1 + 0.2, 79.54, 'kg'), '82.3 → 79.5 kg');
  assert.equal(goalPairText(82, 79.5, 'kg'), '82 → 79.5 kg');
  assert.equal(goalPairText(21.26, 18, '%'), '21.3% → 18%');
});

test('the caption keeps the window and adds the last weigh-in when it was not today (#4393)', () => {
  assert.equal(weightCaption(14, '2026-12-08', '2026-12-09'), 'Last 14 days · last logged 8 Dec');
  assert.equal(weightCaption(14, '2026-12-09', '2026-12-09'), 'Last 14 days');
  assert.equal(weightCaption(14, null, '2026-12-09'), 'Last 14 days');
});
