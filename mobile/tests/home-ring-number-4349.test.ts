// #4349: the number inside the 58 px Home nutrition ring stays clear of the stroke. "1,850" at 11 sp is about
// 31 dp wide and the hole about 35, so it shrinks to a box inside the hole.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { sizes, spacing } from '../src/shared/theme/tokens.ts';

test('the ring number shrinks to fit a box narrower than the hole', () => {
  const home = readFileSync(new URL('../src/features/home/components/HomeWidgets.tsx', import.meta.url), 'utf8');
  assert.match(home, /variant="ringValue"\s+numberOfLines=\{1\}\s+adjustsFontSizeToFit\s+minimumFontScale=\{0\.6\}/);
  const hole = sizes.homeNutritionRing - 2 * sizes.homeNutritionRingStroke;
  const box = hole - 3 * spacing.xxs;
  assert.ok(box <= hole - 4 && box >= 27, `${box}`);
});
