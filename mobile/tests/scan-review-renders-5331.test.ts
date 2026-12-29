// #5331. Log Food shows what logging a scanned or described meal will store.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import {
  MEAL, box, close, dom, log, per100, review, reviewed, text, type, TYPED_COMMIT_MS,
} from './fixtures/scan-review-harness-5331.ts';

const win = (globalThis as any).window;
const doc = () => (globalThis as any).document;

test('the review, the amount step and the log all say 272', async () => {
  await review();
  assert.deepEqual(reviewed(), { calories: 272, proteinG: 6.4, carbsG: 58, fatG: 0.6 });
  await dom.click('Next');
  assert.ok(text().includes('272 kcal'), 'the macro line');
  assert.ok(text().includes('272 / 3,000 kcal'), 'today after logging');
  const logged = await log();
  assert.deepEqual(logged.rows.map((r) => r.calories), [260, 12]);
  assert.equal(logged.calories, 272);
});

test('a changed quantity shows the rows rounded one by one', async () => {
  await review();
  await dom.click('Next');
  await dom.click('1.5×');
  const logged = await (async () => {
    assert.ok(text().includes('408 kcal'));
    assert.ok(text().includes('408 / 3,000 kcal'));
    return log();
  })();
  assert.equal(logged.calories, 408);
});

test('changing an ingredient’s weight moves from one logged total to the next', async () => {
  await review();
  const seen: number[] = [];
  const watch = new win.MutationObserver(() => {
    const shown = box('Calories (kcal)')?.value;
    if (shown !== undefined && seen.at(-1) !== Number(shown)) seen.push(Number(shown));
  });
  watch.observe(doc().getElementById('root'), { subtree: true, childList: true, attributes: true });
  await type('Q5331 rice grams', '100');
  watch.disconnect();
  assert.equal(reviewed().calories, 142);
  assert.ok(seen.every((v) => v === 272 || v === 142), `only logged totals were on screen: ${seen}`);
  await dom.click('Next');
  assert.equal((await log()).calories, 142);
});

test('typing a name keeps the ingredients and what is typed', async () => {
  await review();
  await type('Food name', 'Q5331 supper');
  assert.equal(box('Food name').value, 'Q5331 supper');
  assert.equal(reviewed().calories, 272);
  await dom.click('Next');
  const logged = await log();
  assert.equal(logged.rows.length, 2);
  assert.equal(logged.calories, 272);
});

test('a macro edited by hand makes it one food, stored with the pooled figures as before', async () => {
  await review();
  await type('Protein (g)', '20');
  // One food now: its other figures are the meal's own, which is what is stored.
  assert.deepEqual(reviewed(), { calories: 350, proteinG: 20, carbsG: 58, fatG: 0.6 });
  await dom.click('Next');
  assert.ok(text().includes('350 kcal'));
  const logged = await log();
  assert.deepEqual(logged.rows, [{ name: 'Q5331 bowl', calories: 350, q: 1 }]);
});

test('a single ingredient still shows and stores its pooled figures', async () => {
  await review({ ...MEAL, servingSizeG: 1500, calories: 1950, proteinG: 40.5, carbsG: 420, fatG: 4.5, ingredients: [per100('Q5331 rice', 1500, 130, 2.7, 28, 0.3)] });
  assert.equal(reviewed().calories, 1950);
  await dom.click('Next');
  assert.ok(text().includes('1,950 kcal'));
  assert.equal((await log()).calories, 1950);
});

const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
/** A key into a box, with no pause and no render after it: call inside `dom.act`. */
function key(label: string, value: string) {
  setter.call(box(label), value);
  box(label).dispatchEvent(new win.Event('input', { bubbles: true }));
}

const ONE = { ...MEAL, ingredients: [per100('Q5331 rice', 200, 130, 2.7, 28, 0.3)], calories: 260, proteinG: 5.4, carbsG: 56 };
for (const [what, scan] of [['a meal of several ingredients', MEAL], ['a single food', ONE]] as const) {
  test(`${what}: a key pressed as the last ones are sent up is kept`, async () => {
    await review(scan);
    await dom.act(async () => {
      key('Food name', 'Q5331 supp');
      await dom.wait(TYPED_COMMIT_MS + 40);
      // Sent up, and the sheet has not drawn it yet.
      key('Food name', 'Q5331 supper');
    });
    await dom.act(async () => dom.wait(TYPED_COMMIT_MS + 40));
    assert.equal(box('Food name').value, 'Q5331 supper');
  });
}

test('a weight changed just after a total was typed leaves the typed figures alone', async () => {
  await review();
  await dom.act(async () => {
    key('Calories (kcal)', '500');
    // Before the typing has been sent up: the stepper sends it, which ends the ingredient list.
    key('Q5331 rice grams', '205');
  });
  assert.deepEqual(reviewed(), { calories: 500, proteinG: 6.4, carbsG: 58, fatG: 0.6 });
  assert.equal(box('Q5331 rice grams'), null);
});

after(close);
