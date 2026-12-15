import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4791 item 1.1: a keystroke in Log Food's search renders the box and the list, not the sheet
// around them, and a row whose food did not change is not rendered again.
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the sheet no longer holds the search text', () => {
  const logger = src('features/nutrition/components/FoodLogger.tsx');
  assert.doesNotMatch(logger, /const \[query, setQuery\]/);
  assert.doesNotMatch(logger, /useFoodSearch\(/);
  assert.match(logger, /<FoodSearchPanel/);
  const panel = src('features/nutrition/components/FoodSearchPanel.tsx');
  assert.match(panel, /useDeferredValue\(query\)/);
  assert.match(panel, /export const FoodRow = memo\(/);
  assert.match(panel, /export const FoodResultList = memo\(/);
});

test('the ingredient picker and My Foods filter keep their text out of the sheet', () => {
  const picker = src('features/nutrition/components/IngredientPicker.tsx');
  assert.match(picker, /useDeferredValue\(/);
  assert.match(picker, /memo\(/);
  const meals = src('features/nutrition/components/SavedMealList.tsx');
  assert.match(meals, /const MealRow = memo\(/);
  assert.doesNotMatch(src('features/nutrition/components/FoodLogger.tsx'), /setMealQuery/);
});

const panelFile = here('../../src/features/nutrition/components/FoodSearchPanel.tsx');
const stubs = here('./food-panel-stubs-4791.ts');
const dom = await loadDom([
  {
    from: panelFile,
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../../workouts/data/WorkoutDataProvider',
      '../data/NutritionProvider',
      '../data/useFoodSearch',
    ],
  },
]);
const { FoodSearchPanel } = await import(panelFile);
const { counts, live } = await import('./fixtures/food-panel-stubs-4791.ts');

const food = (i: number) => ({
  id: `f${i}`, name: `Sample food ${i}`, servingSizeG: 100, calories: 100, proteinG: 1,
  carbsG: 1, fatG: 1, source: 'manual',
});
live.foods = Array.from({ length: 40 }, (_, i) => food(i));
live.phoneRecent = live.foods;

let sheetRenders = 0;
const held = { current: '' };
function Sheet() {
  sheetRenders++;
  return dom.h(FoodSearchPanel, { date: '2026-01-05', tab: 'recent', held, onPick: () => {}, onReview: () => {} });
}

test('typing renders the box, not the sheet, and no row whose food is unchanged', async () => {
  await dom.act(async () => dom.root.render(dom.h(Sheet)));
  await dom.act(async () => dom.wait(10));
  assert.equal(counts.rows, 40, 'every recent row drew once on open');
  const input = (globalThis as any).document.querySelector('input');
  const setter = Object.getOwnPropertyDescriptor((globalThis as any).window.HTMLInputElement.prototype, 'value')!.set!;
  const sheetBefore = sheetRenders;
  const rowsBefore = counts.rows;
  const fieldBefore = counts.field;
  for (const text of ['S', 'Sa', 'Sam', 'Samp', 'Sampl', 'Sample']) {
    await dom.act(async () => {
      setter.call(input, text);
      input.dispatchEvent(new (globalThis as any).window.Event('input', { bubbles: true }));
    });
  }
  assert.equal(sheetRenders, sheetBefore, 'the sheet does not render per keystroke');
  assert.equal(counts.rows, rowsBefore, 'rows that still match are not drawn again');
  assert.ok(counts.field - fieldBefore >= 6, 'the box echoes each keystroke');
  assert.equal(held.current, 'Sample', 'the sheet-held copy follows the box');
});

test('narrowing the text draws only what changes', async () => {
  const input = (globalThis as any).document.querySelector('input');
  const setter = Object.getOwnPropertyDescriptor((globalThis as any).window.HTMLInputElement.prototype, 'value')!.set!;
  const before = counts.rows;
  await dom.act(async () => {
    setter.call(input, 'Sample food 3');
    input.dispatchEvent(new (globalThis as any).window.Event('input', { bubbles: true }));
  });
  await dom.act(async () => dom.wait(10));
  // "Sample food 3", "Sample food 30" to "Sample food 39": the rows that stay are not drawn again.
  assert.equal(counts.rows, before, 'the surviving rows keep their render');
  assert.equal((globalThis as any).document.querySelectorAll('button').length, 11);
});

test('the text the sheet held comes back when the panel remounts', async () => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(Sheet)));
  assert.equal((globalThis as any).document.querySelector('input').value, 'Sample food 3');
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
