import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4768 item 3: typing in one note must not re-draw every card.
const component = here('../../src/features/trials/components/TrialCard.tsx');
const stubs = here('./trial-card-stubs.ts');
const dom = await loadDom([
  {
    from: component,
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', './TrialNote', './SaveFailedNote'],
  },
]);
const { TrialCard } = await import(component);
const { renders, resetRenders } = await import('./fixtures/trial-card-stubs.ts');

const noop = () => {};
const card = (id: string, note: string, handlers = { onToggle: noop, onOpen: noop, onVerdict: noop, onNote: noop }) =>
  dom.h(TrialCard, {
    key: id,
    id,
    name: `Trial ${id}`,
    sentence: 'A made-up sentence.',
    on: false,
    lastOpened: null,
    verdict: null,
    note,
    failed: false,
    ...handlers,
  });
const list = (notes: Record<string, string>, handlers?: Parameters<typeof card>[2]) =>
  dom.h('div', null, ...Object.entries(notes).map(([id, note]) => card(id, note, handlers)));

test('a card is memoised, so a parent that re-draws with the same props does not re-draw it', async () => {
  assert.equal((TrialCard as { $$typeof: symbol }).$$typeof, Symbol.for('react.memo'));
  resetRenders();
  const handlers = { onToggle: noop, onOpen: noop, onVerdict: noop, onNote: noop };
  await dom.act(async () => dom.root.render(list({ a: '', b: '', c: '' }, handlers)));
  assert.deepEqual(renders, { 'Trial a': 1, 'Trial b': 1, 'Trial c': 1 });
  await dom.act(async () => dom.root.render(list({ a: 'x', b: '', c: '' }, handlers)));
  assert.deepEqual(renders, { 'Trial a': 2, 'Trial b': 1, 'Trial c': 1 });
});
