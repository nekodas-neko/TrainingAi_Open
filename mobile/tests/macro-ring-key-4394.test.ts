// #4394 row 1: the bare percentages above the grams are gone and the ring has a key.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const card = readFileSync(new URL('../src/features/nutrition/components/NutritionEnergyCard.tsx', import.meta.url), 'utf8');

test('the ring has a key and no column prints a bare percentage', () => {
  assert.match(card, /<Legend[\s\S]*?'Ring: share of calories', shape: 'text'[\s\S]*?'Protein'[\s\S]*?'Carbs'[\s\S]*?'Fat'/);
  assert.doesNotMatch(card, /variant="macroShare"/);
  assert.doesNotMatch(card, /\* 100\) : 0\}%/);
});

test('a screen reader still hears each share, with the grams it belongs to', async () => {
  const { macroSpoken } = await import('../src/features/nutrition/data/energy-model.ts');
  assert.equal(macroSpoken('Protein', 40.4, 150, 0.25), 'Protein, 40 of 150 grams, 25% of calories');
  assert.equal(macroSpoken('Fat', 10, null, 0.3), 'Fat, 10 grams, 30% of calories');
  assert.equal(macroSpoken('Carbs', null, 200, 0), 'Carbs, no figure yet, target 200 grams');
  assert.equal(macroSpoken('Carbs', null, null, 0), 'Carbs, no figure yet');
  assert.match(card, /accessibilityLabel=\{macroSpoken\(/);
});
