// #4394 rows 1 and 2: each column and bar says its own name and state, so the keys are not read again.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('both keys are hidden from the screen reader', () => {
  assert.match(read('features/nutrition/components/NutritionEnergyCard.tsx'), /<Legend\s+decorative\s+items=/);
  assert.match(read('features/health/components/ProgressPanel.tsx'), /<Legend decorative items=\{strengthBarKey/);
  const legend = read('shared/ui/Legend.tsx');
  assert.match(legend, /accessibilityElementsHidden=\{decorative\}/);
  assert.match(legend, /importantForAccessibility=\{decorative \? 'no-hide-descendants' : 'auto'\}/);
});
