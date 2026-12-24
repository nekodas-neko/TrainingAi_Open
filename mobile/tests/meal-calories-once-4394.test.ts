// #4394 row 6: a meal's calories are in its header; rows say "kcal"; the line under the foods is macros only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(`../src/features/nutrition/${path}`, import.meta.url), 'utf8');

test('a food row names its unit', () => {
  assert.match(read('screens/NutritionScreen.tsx'), /trailing=\{<AppText variant="caption">\{formatKcal\(log\.calories\)\}<\/AppText>\}/);
});

test('the line under a meal names the three macros and no calories', () => {
  assert.match(read('screens/NutritionScreen.tsx'), /<MealMacroLine value=\{totals\(rows\)\} \/>/);
  const source = read('components/NutritionElements.tsx');
  const line = source.slice(source.indexOf('export function MealMacroLine'), source.indexOf('\n}\n', source.indexOf('export function MealMacroLine')));
  assert.match(line, /\['Protein', 'Carbs', 'Fat'\]/);
  assert.match(line, /' · '/);
  assert.doesNotMatch(line, /calories|formatKcal/);
});

test('a group that is the whole meal does not repeat the meal total', () => {
  assert.match(read('screens/NutritionScreen.tsx'), /grouped\.size > 1 && <MacroLine value=\{totals\(logs\)\} \/>/);
});
