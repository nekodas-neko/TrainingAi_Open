import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4721, rendered: the question asked before another account's unsent changes are removed.
const sheetFile = here('../../src/features/account/components/AccountSwitchSheet.tsx');
const stubs = here('./account-switch-stubs-4721.ts');
const dom = await loadDom([{ from: sheetFile, to: stubs, specifiers: ['../../../shared/ui', '../AccountProvider'] }]);
const { AccountSwitchSheet } = await import(sheetFile);
const { account, answers } = await import('./fixtures/account-switch-stubs-4721.ts');
const text = () => document.getElementById('root')!.textContent ?? '';
const show = async (count: number | null, phoneOnly: string[] = []) => {
  account.state.unsentSwitch = count === null ? null : { count, phoneOnly };
  await dom.act(async () => dom.root.render(dom.h(AccountSwitchSheet, { key: Math.random() })));
};

test('no question, no sheet', async () => {
  await show(null);
  assert.equal(text(), '');
});

test('the sheet says how many, and each way out gives its answer', async () => {
  await show(4);
  assert.ok(text().includes(
    "4 changes from your other account haven't been sent yet. Signing in here removes them from this phone.",
  ));
  await dom.click('Go back');
  await dom.click('Close');
  await dom.click('Sign in anyway');
  assert.deepEqual(answers, [false, false, true]);
});

test('one change reads as one', async () => {
  await show(1);
  assert.ok(text().includes(
    "1 change from your other account hasn't been sent yet. Signing in here removes it from this phone.",
  ));
});

// #4971: the approved lines for what only the phone holds, under the sentence or on their own.
const sets = 'Unfinished workout: 5 sets on this phone only until you finish it.';
const notes = 'Trials notes on this phone only: 2.';

test('the phone-only lines sit under the unsent sentence', async () => {
  await show(1, [sets, notes]);
  assert.ok(text().includes(`removes it from this phone.\n${sets}\n${notes}`));
});

test('with only phone-only things the unsent sentence is left out', async () => {
  await show(0, [notes]);
  assert.ok(text().includes(notes));
  assert.ok(!text().includes('been sent yet'));
});
