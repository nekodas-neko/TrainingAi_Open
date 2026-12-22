import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { noteAccountWipe } from '../src/core/account-caches.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4964: Log Food's boxes hold typing for 150 ms before sending it up; an admin reset inside that
// gap drops it. With no wipe the box still calls commit as it unmounts; that alone does not save the text
// on a real sign-out, where the sheet unmounts with it (#4969).
const fieldsFile = here('../../src/features/nutrition/components/FoodLoggerFields.tsx');
const dom = await loadDom([
  { from: fieldsFile, to: here('./logger-fields-stubs-4791.ts'), specifiers: ['../../../shared/ui', './NutritionElements'] },
]);
const { DescribeFood, newTyped } = await import(fieldsFile);
const win = (globalThis as any).window;
const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
const typed = { current: newTyped() };
const commits: Record<string, unknown>[] = [];
const mount = () =>
  dom.act(async () =>
    dom.root.render(dom.h(DescribeFood, { value: '', busy: false, typed, commit: (p: Record<string, unknown>) => commits.push(p), onAnalyse: () => {} })),
  );
const type = (text: string) =>
  dom.act(async () => {
    const input = (globalThis as any).document.querySelector('input[aria-label="What did you eat?"]');
    setter.call(input, text);
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
const unmount = () => dom.act(async () => dom.root.render(null));
after(unmount);

test('typing waiting when the account is wiped is not sent up', async () => {
  await mount();
  commits.length = 0;
  await type('made-up stew');
  noteAccountWipe();
  await unmount();
  assert.deepEqual(commits, []);
});

test('with no wipe, unmounting the box still calls commit (saving it at sign-out is #4969)', async () => {
  await mount();
  commits.length = 0;
  await type('made-up soup');
  await unmount();
  assert.deepEqual(commits, [{ text: 'made-up soup' }]);
});
