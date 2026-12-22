import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4565 item 6, rendered: Forget on the strap card asks first; Connect stays one tap.
const cardFile = here('../../src/features/devices/components/ChestStrapCard.tsx');
const stubs = here('./scale-card-stubs-4565.ts');
const dom = await loadDom([
  { from: cardFile, to: stubs, specifiers: ['../../../shared/ui', '../strap/StrapProvider'] },
]);
const { ChestStrapCard } = await import(cardFile);
const { strap } = await import('./fixtures/scale-card-stubs-4565.ts');
const html = () => document.getElementById('root')!.textContent ?? '';

test('Forget opens a confirm; only its Forget forgets', async () => {
  await dom.act(async () => dom.root.render(dom.h(ChestStrapCard, {})));
  await dom.click('Forget');
  assert.equal(strap.forgets, 0);
  assert.match(html(), /Forget this strap\?You will need to pair it again\./);
  await dom.click('Keep paired');
  assert.equal(strap.forgets, 0);
  await dom.click('Forget');
  const confirm = [...document.querySelectorAll('[role=dialog] button')] as HTMLButtonElement[];
  await dom.act(async () => confirm.find((b) => b.textContent === 'Forget')!.click());
  assert.equal(strap.forgets, 1);
});

test('Connect is still one tap', async () => {
  strap.state.link = 'disconnected';
  await dom.act(async () => dom.root.render(dom.h(ChestStrapCard, {})));
  assert.match(html(), /Connect/);
  assert.doesNotMatch(html(), /Forget this strap/);
});
