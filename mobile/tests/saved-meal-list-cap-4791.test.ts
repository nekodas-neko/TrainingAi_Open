// #4791 item 1.5: My Foods draws a page of saved meals at a time. The list sits inside the sheet's
// own scroll view, so it cannot be virtualised without changing how it scrolls; a "Show more" row
// stands in. The count above the list still says how many there are.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { MEAL_LIST_PAGE, visibleMeals } from '../src/features/nutrition/data/saved-meal-list.ts';

const listFile = here('../../src/features/nutrition/components/SavedMealList.tsx');
const stubs = here('./saved-meal-list-stubs-4791.ts');
const dom = await loadDom([
  {
    from: listFile, to: stubs,
    specifiers: ['../../../shared/theme/ThemeProvider', '../../../shared/ui', '../data/NutritionProvider'],
  },
]);
const { SavedMealList } = await import(listFile);
const { counts, live } = await import('./fixtures/saved-meal-list-stubs-4791.ts');

const meal = (i: number) => ({
  id: `m${i}`, name: `Sample meal ${i}`, servings: 1, totals: { calories: 100 }, mealTypeIds: [],
  imageDataUri: null, items: [{ foodItem: { name: `Sample ingredient ${i}` } }],
});
live.meals = Array.from({ length: 100 }, (_, i) => meal(i));
const doc = (globalThis as any).document;
const buttons = () => [...doc.querySelectorAll('button')].map((b: any) => b.textContent as string);

test('a page of rows and a Show more row, not every meal', () => {
  assert.deepEqual(visibleMeals([1, 2, 3, 4, 5], 3), { rows: [1, 2, 3], left: 2 });
  assert.deepEqual(visibleMeals([1, 2], 3), { rows: [1, 2], left: 0 });
});

test('100 saved meals draw one page on open, and Show more draws the next', async () => {
  await dom.act(async () =>
    dom.root.render(dom.h(SavedMealList, { date: '2026-01-05', onOpen: () => {}, held: { current: '' } })),
  );
  // Rows plus the Show more row.
  assert.equal(counts.rows, MEAL_LIST_PAGE + 1, 'one page of meals and the Show more row');
  assert.ok(buttons().includes('Show more (70 left)'));
  const before = counts.rows;
  await dom.click('Show more (70 left)');
  assert.equal(buttons().filter((t) => t.startsWith('Sample meal')).length, 2 * MEAL_LIST_PAGE);
  // The first page's rows were not drawn again.
  assert.equal(counts.rows - before, MEAL_LIST_PAGE + 1, `${counts.rows - before} rows drawn for the second page`);
  // On main all 100 rows drew when the tab opened.
});

test('a filter that matches few meals shows them all and no Show more row', async () => {
  const input = doc.querySelector('input');
  const setter = Object.getOwnPropertyDescriptor((globalThis as any).window.HTMLInputElement.prototype, 'value')!.set!;
  await dom.act(async () => {
    setter.call(input, 'Sample meal 9');
    input.dispatchEvent(new (globalThis as any).window.Event('input', { bubbles: true }));
  });
  const texts = buttons();
  assert.equal(texts.filter((t) => t.startsWith('Sample meal')).length, 11, '9 and 90 to 99');
  assert.ok(!texts.some((t) => t.startsWith('Show more')));
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
