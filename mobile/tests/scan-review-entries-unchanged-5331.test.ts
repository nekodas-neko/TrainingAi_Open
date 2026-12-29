// #5331. Only what Log Food shows moved: what it hands the store is, figure for figure, what it
// handed over before. Every expected value here also passes on the code from before the change.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { MEAL, close, dom, log, per100, review, sent, type } from './fixtures/scan-review-harness-5331.ts';

const row = (name: string, servingSizeG: number, calories: number, proteinG: number, carbsG: number, fatG: number, quantityMultiplier = 1, source = 'ai') =>
  ({ name, servingSizeG, calories, proteinG, carbsG, fatG, source, quantityMultiplier });

test('a described meal, as it came', async () => {
  await review();
  await dom.click('Next');
  await log();
  assert.deepEqual(sent, [
    row('Q5331 rice', 200, 260, 5.4, 56, 0.6),
    row('Q5331 sauce', 100, 90, 1, 2, 0),
  ]);
});

test('at 1.5 times', async () => {
  await review();
  await dom.click('Next');
  await dom.click('1.5×');
  await log();
  assert.deepEqual(sent, [
    row('Q5331 rice', 200, 260, 5.4, 56, 0.6, 1.5),
    row('Q5331 sauce', 100, 90, 1, 2, 0, 1.5),
  ]);
});

test('after a weight is changed', async () => {
  await review();
  await type('Q5331 rice grams', '100');
  await dom.click('Next');
  await log();
  assert.deepEqual(sent, [
    row('Q5331 rice', 100, 130, 2.7, 28, 0.3),
    row('Q5331 sauce', 100, 90, 1, 2, 0),
  ]);
});

test('after a macro is edited by hand: one food with the meal’s pooled figures', async () => {
  await review();
  await type('Protein (g)', '20');
  await dom.click('Next');
  await log();
  assert.equal(sent.length, 1);
  const { calories, proteinG, carbsG, fatG, source } = sent[0] as Record<string, unknown>;
  assert.deepEqual({ calories, proteinG, carbsG, fatG, source }, { calories: 350, proteinG: 20, carbsG: 58, fatG: 0.6, source: 'manual' });
});

test('one ingredient: one food', async () => {
  await review({ ...MEAL, ingredients: [per100('Q5331 rice', 200, 130, 2.7, 28, 0.3)], calories: 260, proteinG: 5.4, carbsG: 56 });
  await dom.click('Next');
  await log();
  assert.equal(sent.length, 1);
  assert.equal((sent[0] as { calories: number }).calories, 260);
});

after(close);
