// #5343, #5344 on the real Log Food sheet: an amount that cannot be logged stays in the box with the
// reason and holds the button, and a converted amount has no float tail. Made-up foods and figures.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { close, dom, log, per100, review, sent, settle } from './fixtures/scan-review-harness-5331.ts';
import { button, errorUnder, input, leave, typeInto } from './fixtures/amount-box-5343.ts';

const act = (fn: () => Promise<unknown>) => dom.act(fn);
const type = (label: string, text: string) => typeInto(act, label, text);
const food = { name: 'Q5343 oats', servingSizeG: 50, calories: 190, proteinG: 6, carbsG: 30, fatG: 4, origin: 'text' };
const toGrams = async () => {
  await review(food);
  await dom.click('Next');
  await dom.click('Grams');
};

after(close);

test('an amount below the smallest stays, says why, and Log food does nothing', async () => {
  await toGrams();
  await type('Grams', '0.4');
  await leave(act, 'Grams');
  assert.equal(input('Grams').value, '0.4', 'what was typed is kept');
  assert.equal(errorUnder('Grams'), 'The smallest amount is 0.5 g.');
  assert.equal(button('Log food').disabled, true);
});

test('empty, zero, a comma and a huge number each get an answer', async () => {
  await toGrams();
  for (const [typed, answer] of [
    ['', 'Enter an amount in grams.'],
    ['0', 'The smallest amount is 0.5 g.'],
    ['0,4', 'The smallest amount is 0.5 g.'],
    ['99999', 'The largest amount is 5,000 g.'],
    ['ten', 'Enter a number, such as 14 or 1.5.'],
  ]) {
    await type('Grams', typed);
    await leave(act, 'Grams');
    assert.equal(input('Grams').value, typed);
    assert.equal(errorUnder('Grams'), answer, `"${typed}"`);
    assert.equal(button('Log food').disabled, true, `"${typed}"`);
  }
  await type('Grams', '14,5');
  assert.equal(errorUnder('Grams'), null);
  assert.equal(button('Log food').disabled, false);
});

test('the servings box names the limit in servings, and a chip clears the refusal', async () => {
  await review(food);
  await dom.click('Next');
  await type('Servings', '0.001');
  assert.equal(errorUnder('Servings'), 'The smallest amount is 0.01 servings.');
  assert.equal(button('Log food').disabled, true);
  await dom.click('1.5×');
  assert.equal(errorUnder('Servings'), null);
  assert.equal(input('Servings').value, '1.5');
  assert.equal(button('Log food').disabled, false);
});

test('14 g of a 50 g serving reads 14, and the same quantity is logged (#5344)', async () => {
  await toGrams();
  await type('Grams', '14');
  await leave(act, 'Grams');
  assert.equal(input('Grams').value, '14');
  assert.deepEqual((await log()).rows.map((r) => r.q), [0.28]);
});

test('a scanned ingredient takes a decimal, and holds Next while its grams cannot be used', async () => {
  await review({
    name: 'Q5343 bowl', servingSizeG: 300, calories: 350, proteinG: 6, carbsG: 58, fatG: 1, origin: 'text',
    ingredients: [per100('Q5343 rice', 200, 130, 3, 28, 0), per100('Q5343 sauce', 100, 90, 1, 2, 0)],
  });
  const box = 'Q5343 sauce grams';
  for (const [typed, answer] of [
    ['', 'Enter an amount in grams.'],
    ['0', 'The smallest amount is 0.1 g.'],
    ['0.05', 'The smallest amount is 0.1 g.'],
    ['6000', 'The largest amount is 5,000 g.'],
  ]) {
    await type(box, typed);
    await leave(act, box);
    assert.equal(input(box).value, typed);
    assert.equal(errorUnder(box), answer);
    assert.equal(button('Next').disabled, true);
  }
  for (const typed of ['0', '0.', '0.6']) await type(box, typed);
  await leave(act, box);
  await settle();
  assert.equal(input(box).value, '0.6', 'the point is not lost on the way');
  assert.equal(button('Next').disabled, false);
  await dom.click('Next');
  await log();
  assert.equal((sent[1] as { servingSizeG: number }).servingSizeG, 1);
});

const toggle = (title: string) =>
  [...(globalThis as any).document.querySelectorAll('button[aria-expanded]')].find(
    (b: any) => b.textContent === title,
  ) as any;

test('the ingredient list cannot be closed over a refused amount', async () => {
  await review({
    ...food,
    ingredients: [
      per100('Q5343 flour', 40, 300, 0, 0, 0),
      per100('Q5343 sugar', 10, 400, 0, 0, 0),
    ],
  });
  await type('Q5343 flour grams', '0');
  await act(async () => void toggle('Ingredients').click());
  await settle();
  assert.equal(!!input('Q5343 flour grams'), true, 'the box is still there');
  assert.equal(button('Next').disabled, true);
  await type('Q5343 flour grams', '30');
  await act(async () => void toggle('Ingredients').click());
  assert.equal(!!input('Q5343 flour grams'), false, 'it closes once the amount is good');
});

test('several ingredients take 0.1 g; one alone takes 0.5 g (#5352)', async () => {
  await review({ ...food, ingredients: [per100('Q5343 flour', 40, 300, 0, 0, 0), per100('Q5343 salt', 2, 0, 0, 0, 0)] });
  await type('Q5343 salt grams', '0.4');
  assert.equal(errorUnder('Q5343 salt grams'), null);
  assert.equal(button('Next').disabled, false);
  await type('Q5343 salt grams', '0.05');
  assert.equal(errorUnder('Q5343 salt grams'), 'The smallest amount is 0.1 g.');
  await review({ ...food, ingredients: [per100('Q5343 salt', 2, 0, 0, 0, 0)] });
  await type('Q5343 salt grams', '0.4');
  assert.equal(errorUnder('Q5343 salt grams'), 'The smallest amount is 0.5 g.');
});
