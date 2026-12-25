import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4349 choice 3A: making a program active is a named button in the opened row, not a bare tick.
const stubs = here('./program-card-stubs.ts');
const dom = await loadDom([
  { from: here('../../src/features/programs/ProgramCard.tsx'), to: stubs, specifiers: ['../../shared/ui', '../../shared/theme/ThemeProvider'] },
]);
const { ProgramCard } = await import('../src/features/programs/ProgramCard.tsx');

const root = () => (globalThis as unknown as { document: Document }).document.getElementById('root')!;
const TITLE = 'Make this my active program';
let activations = 0;
async function show(isActive: boolean) {
  const noop = () => {};
  const program = { id: 'p', name: 'Test program', isActive, phaseMode: 'automatic', sessions: [] };
  await dom.act(async () =>
    dom.root.render(
      dom.h(ProgramCard, { key: String(isActive), program, active: isActive, pending: false, busy: false, onEdit: noop, onActivate: () => activations++, onDelete: noop, onReview: noop }),
    ),
  );
}
const buttons = () => [...root().querySelectorAll('button')].map((b) => b.textContent);

after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('an inactive program: no tick on the row, a named button above Delete, and the pencil stays', async () => {
  await show(false);
  assert.deepEqual([...root().querySelectorAll('header i')].map((i) => i.getAttribute('data-icon')), ['edit']);
  const list = buttons();
  assert.equal(list.indexOf(TITLE), list.indexOf('Delete program') - 1);
  const named = [...root().querySelectorAll('button')].find((b) => b.textContent === TITLE)!;
  assert.equal(named.getAttribute('aria-label'), `${TITLE}: Test program`, 'the spoken name holds the visible words');
  await dom.click(TITLE);
  assert.equal(activations, 1);
});

test('the active program has no such button', async () => {
  await show(true);
  assert.ok(!buttons().includes(TITLE));
});

// #5194: the program in use after the active one is deleted carries the mark, and can still be switched on.
test('a program in use but not switched on acts as the active one and keeps its button', async () => {
  const program = { id: 'p', name: 'Test program', isActive: false, phaseMode: 'ai_dynamic', sessions: [{ id: 's', name: 'Upper' }] };
  const noop = () => {};
  await dom.act(async () =>
    dom.root.render(
      dom.h(ProgramCard, { key: 'fallback', program, active: true, pending: false, busy: false, onEdit: noop, onActivate: noop, onDelete: noop, onReview: noop }),
    ),
  );
  assert.match(root().textContent ?? '', /Review Upper/);
  assert.ok(buttons().includes(TITLE));
});
