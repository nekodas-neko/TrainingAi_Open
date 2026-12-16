// #4791 items 1.1 and 1.2: typing in Describe food, Correction and the review fields renders the
// box, not the Log Food sheet around it, and what is typed still reaches the draft.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { useState } from 'react';
import { here, loadDom } from './fixtures/dom-harness.ts';

const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the sheet holds no per-key text state for those boxes', () => {
  const logger = src('features/nutrition/components/FoodLogger.tsx');
  assert.doesNotMatch(logger, /onChangeText=\{\(text\) => update\(\{ text \}\)\}/);
  assert.doesNotMatch(logger, /<NutritionFieldsForm/);
  assert.match(logger, /<DescribeFood/);
  assert.match(logger, /<RefineEstimate/);
  assert.match(logger, /<ReviewFields/);
});

const fieldsFile = here('../../src/features/nutrition/components/FoodLoggerFields.tsx');
const stubs = here('./logger-fields-stubs-4791.ts');
const dom = await loadDom([
  { from: fieldsFile, to: stubs, specifiers: ['../../../shared/ui', './NutritionElements'] },
]);
const { DescribeFood, RefineEstimate, ReviewFields, newTyped, TYPED_COMMIT_MS } = await import(fieldsFile);
const { counts } = await import('./fixtures/logger-fields-stubs-4791.ts');

const win = (globalThis as any).window;
const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
const type = (label: string, text: string) =>
  dom.act(async () => {
    const input = (globalThis as any).document.querySelector(`input[aria-label="${label}"]`);
    setter.call(input, text);
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
const keys = async (label: string, phrase: string) => {
  for (let i = 1; i <= phrase.length; i++) await type(label, phrase.slice(0, i));
};

// The sheet: a root that owns the draft in state, counts its renders, and merges a box's commit the
// way the real one does.
let sheetRenders = 0;
let draft: { text: string; fields: Record<string, string> } = { text: '', fields: { name: 'Stew' } };
const analysed: string[] = [];
const typed = { current: newTyped() };
let setDraft: (d: typeof draft) => void = () => {};
const commit = (patch: Record<string, unknown>) => {
  draft = { ...draft, ...patch } as typeof draft;
  setDraft(draft);
};
function Sheet({ step }: { step: 'pick' | 'refine' | 'review' }) {
  sheetRenders++;
  const [d, set] = useState(draft);
  setDraft = set;
  const send = (t: string) => void analysed.push(t);
  return step === 'pick'
    ? dom.h(DescribeFood, { value: d.text, busy: false, typed, commit, onAnalyse: send })
    : step === 'refine'
      ? dom.h(RefineEstimate, { value: d.text, busy: false, typed, commit, onRefine: send })
      : dom.h(ReviewFields, { value: d.fields, typed, commit });
}
let opened = 0;
// A fresh sheet each time: its state starts from the draft the test set.
const show = async (step: 'pick' | 'refine' | 'review') => {
  await dom.act(async () => dom.root.render(null));
  await dom.act(async () => dom.root.render(dom.h(Sheet, { step, key: ++opened })));
};

for (const [step, label] of [['pick', 'What did you eat?'], ['refine', 'Correction']] as const) {
  test(`${label}: typing renders the box, not the sheet, and the draft gets the text after a pause`, async () => {
    draft = { text: '', fields: { name: 'Stew' } };
    await show(step);
    const sheetBefore = sheetRenders;
    await keys(label, 'two eggs on toast');
    assert.equal(sheetRenders, sheetBefore, 'the sheet does not render per keystroke');
    assert.equal(draft.text, '', 'nothing is sent up mid-word');
    await dom.act(async () => dom.wait(TYPED_COMMIT_MS + 60));
    assert.equal(draft.text, 'two eggs on toast', 'the draft has it after the pause');
    assert.equal(sheetRenders, sheetBefore + 1, 'one sheet render for the whole phrase');
  });
}

test('a button pressed before the pause acts on the full text, and flushing sends it up at once', async () => {
  draft = { text: '', fields: { name: 'Stew' } };
  analysed.length = 0;
  await show('pick');
  await keys('What did you eat?', 'soup');
  await dom.click('Analyse description');
  assert.deepEqual(analysed, ['soup']);
  assert.equal(draft.text, '', 'not sent up yet');
  await dom.act(async () => void [...typed.current.flushers].forEach((f) => f()));
  assert.equal(draft.text, 'soup', 'a flush sends it up with no wait');
});

test('the Analyse button follows the box with no wait', async () => {
  draft = { text: '', fields: { name: 'Stew' } };
  await show('pick');
  const button = () => (globalThis as any).document.querySelector('button');
  assert.equal(button().disabled, true);
  await type('What did you eat?', 'x');
  assert.equal(button().disabled, false);
});

test('a change from above replaces the box, and typing waiting to go up is not sent over it', async () => {
  draft = { text: 'stale', fields: { name: 'Stew' } };
  await show('refine');
  await keys('Correction', 'abc');
  await dom.act(async () => commit({ text: '' }));
  assert.equal((globalThis as any).document.querySelector('input').value, '', 'the refine cleared the box');
  await dom.act(async () => dom.wait(TYPED_COMMIT_MS + 60));
  assert.equal(draft.text, '', 'the old typing did not come back');
});

test('typing in a review field renders the field, and the draft keeps the other fields', async () => {
  draft = { text: '', fields: { name: 'Stew', brand: 'Home' } };
  await show('review');
  const sheetBefore = sheetRenders;
  const fieldsBefore = counts.fields;
  await keys('Food name', 'Beef stew');
  assert.equal(sheetRenders, sheetBefore);
  assert.ok(counts.fields - fieldsBefore >= 9, 'the box echoes each key');
  await dom.act(async () => dom.wait(TYPED_COMMIT_MS + 60));
  assert.deepEqual(draft.fields, { name: 'Beef stew', brand: 'Home' });
});

test('a box that goes away with typing waiting sends it up first', async () => {
  draft = { text: '', fields: { name: 'Stew' } };
  await show('pick');
  await keys('What did you eat?', 'late');
  await dom.act(async () => dom.root.render(null));
  assert.equal(draft.text, 'late');
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
