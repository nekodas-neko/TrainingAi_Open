import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// #4361 item 4: the three multi-step sheets share one footer, main button filling the rest.

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the shared footer gives the main button the remaining width', () => {
  const footer = read('shared/ui/SheetFooter.tsx');
  assert.match(footer, /flex: 1/);
  assert.match(footer, /variant="secondary"/);
});

for (const path of [
  'features/nutrition/components/FoodLogger.tsx',
  'features/meal-plans/components/MealPlansSheet.tsx',
  'features/nutrition/components/EndOfDaySheet.tsx',
]) {
  test(`${path} ends in the shared footer, not its own row of buttons`, () => {
    const src = read(path);
    assert.match(src, /<SheetFooter/);
    assert.doesNotMatch(src, /title="Previous"/);
  });
}
