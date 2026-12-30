import { test } from 'node:test';
import { formatRatio } from '@trainingai/shared/format/number';
import { formatKg } from '@trainingai/shared/format/units';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bodyMetricText, goalPairText } from '../src/features/health/data/body-view';

test('#4559: the ratio and body weight keep their trailing zero', () => {
  assert.equal(formatRatio(1.3), '1.30');
  assert.equal(formatKg(82), '82.0 kg');
  assert.equal(goalPairText(82, 79.5, 'kg'), '82.0 → 79.5 kg');
  // Body fat reads as its card does, which trims a trailing zero: only kilograms are fixed.
  assert.equal(goalPairText(21, 18.25, '%'), '21% → 18.3%');
  assert.equal(goalPairText(-0.04, 0, 'kg'), '0.0 → 0.0 kg');
});

test('#4559: body weight reads to one decimal in the history list too; other figures read as their cards do', () => {
  assert.equal(bodyMetricText('weightKg', 82, 'kg', 1), '82.0 kg');
  assert.equal(bodyMetricText('weightKg', 79.46, 'kg', 1), '79.5 kg');
  assert.equal(bodyMetricText('weightKg', null, 'kg', 1), bodyMetricText('bodyFat', null, 'kg', 1));
  assert.equal(bodyMetricText('bodyFat', 18, '%', 1), '18 %');
  assert.equal(bodyMetricText('steps', 12345, '', 0), '12,345');
});

test('#4559: the Body Weight card, the log-food line and the activity Calories tile use the shared forms', async () => {
  const source = (path: string) => readFile(new URL(`../src/features/${path}`, import.meta.url), 'utf8');
  assert.match(await source('health/components/BodyWeightCards.tsx'), /valueText=\{weight === null \? undefined : formatFixed\(weight, 1\)\}/);
  assert.match(await source('nutrition/components/FoodLogger.tsx'), /\{formatCount\(after\)\} \/ \{formatKcal\(/);
  assert.match(await source('activities/data/activity-cards.ts'), /label: 'Calories \(est\.\)', value: formatCount\(summary\.kcal\)/);
  assert.match(await source('home/components/HomeWidgets.tsx'), /Number\.isFinite\(healthBody\?\.latestWeightKg\) \? formatKg\(/);
});
