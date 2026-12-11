import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4572 item 8. Every running card's pill repeated the run's name ("Easy run" over "Easy run");
// only "Recommended" says anything. The others keep the pill's height, unseen and hidden from
// screen readers, so the carousel does not jump.
const component = here('../../src/features/activities/components/RunCardPill.tsx');
const dom = await loadDom([
  { from: component, to: here('./run-card-pill-stubs.ts'), specifiers: ['../../../shared/ui'] },
]);
const { RunCardPill } = await import(component);

test('the recommended card shows "Recommended"', async () => {
  await dom.act(async () => dom.root.render(dom.h(RunCardPill, { recommended: true })));
  assert.equal(document.querySelector('[data-pill]')!.textContent, 'Recommended');
  assert.equal(document.querySelector('[aria-hidden=true]'), null);
});

test('another card shows no words but keeps a pill-sized, hidden placeholder', async () => {
  await dom.act(async () => dom.root.render(dom.h(RunCardPill, { recommended: false })));
  const pill = document.querySelector('[data-pill]')!;
  assert.equal(pill.textContent!.trim(), '');
  assert.doesNotMatch(document.body.textContent ?? '', /Easy|Recommended/);
  const hidden = pill.closest('[aria-hidden=true]') as HTMLElement | null;
  assert.ok(hidden, 'hidden from assistive tech');
  assert.equal(hidden.style.opacity, '0');
});
