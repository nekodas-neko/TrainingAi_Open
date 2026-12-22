import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// #4372: a denied camera in the Recipes sheet offers the same Open settings button Log Food has.

const read = (path: string) => readFileSync(new URL(`../src/features/nutrition/components/${path}`, import.meta.url), 'utf8');

test('the Recipes sheet shows Open settings when the camera is denied', () => {
  const src = read('RecipesSheet.tsx');
  assert.match(src, /instanceof CameraDeniedError/);
  assert.match(src, /<OpenSettingsButton \/>/);
});

test('Log Food and the Recipes sheet share one Open settings button', () => {
  assert.match(read('OpenSettingsButton.tsx'), /Linking\.openSettings\(\)/);
  assert.match(read('FoodLogger.tsx'), /<OpenSettingsButton \/>/);
  for (const file of ['FoodLogger.tsx', 'RecipesSheet.tsx']) {
    assert.doesNotMatch(read(file), /Linking\.openSettings/, file);
  }
});
