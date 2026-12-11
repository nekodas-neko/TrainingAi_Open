import { test } from 'node:test';
import { formatRatio } from '@trainingai/shared/format/number';
import { formatKg } from '@trainingai/shared/format/units';
import assert from 'node:assert/strict';
import { goalPairText } from '../src/features/health/data/body-view';

test('#4559: the ratio and body weight keep their trailing zero', () => {
  assert.equal(formatRatio(1.3), '1.30');
  assert.equal(formatKg(82), '82.0 kg');
  assert.equal(goalPairText(82, 79.5, 'kg'), '82.0 → 79.5 kg');
  assert.equal(goalPairText(21, 18.25, '%'), '21.0% → 18.3%');
  assert.equal(goalPairText(-0.04, 0, 'kg'), '0.0 → 0.0 kg');
});
