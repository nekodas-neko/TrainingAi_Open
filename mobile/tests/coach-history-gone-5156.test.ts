// #5156: a History row the server says has no Undo left shows why and offers none. The real component,
// rendered. Made-up values.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { MOVED_ON_TEXT } from '../src/features/coach/data/appliedUndo.ts';
import { historySchema } from '../src/features/coach/data/models.ts';

const stubs = here('./coach-undo-stubs-5123.ts');
const history = here('../../src/features/coach/components/CoachHistory.tsx');
const dom = await loadDom([
  {
    from: history,
    to: stubs,
    specifiers: ['../../../shared/ui', '../../workouts/data/WorkoutDataProvider', '../CoachProvider'],
  },
]);
const { CoachHistory } = await import(history);
const { change } = await import(stubs);

const body = () =>
  (globalThis as unknown as { document: { body: { textContent: string; querySelectorAll(s: string): ArrayLike<{ textContent: string }> } } }).document.body;
const buttons = () => Array.from(body().querySelectorAll('button'), (b) => b.textContent);

test('the field survives the read', () => {
  const read = historySchema.parse({ threads: [], changes: [{ ...change, undoGone: 'Not found' }] });
  assert.equal(read.changes[0].undoGone, 'Not found');
});

test('a gone target has no Undo and says so; a restored one has it again', async () => {
  const view = (key: number) => dom.h(CoachHistory, { key, onOpen: () => {}, onNew: () => {}, opening: false });
  change.undoGone = 'Not found';
  await dom.act(() => dom.root.render(view(1)));
  assert.deepEqual(buttons(), ['New conversation']);
  assert.ok(body().textContent.includes(MOVED_ON_TEXT));
  delete change.undoGone;
  await dom.act(() => dom.root.render(view(2)));
  assert.deepEqual(buttons(), ['Undo', 'New conversation']);
  assert.ok(!body().textContent.includes(MOVED_ON_TEXT));
});
