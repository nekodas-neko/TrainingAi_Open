// #5123: Coach's Undo offers a retry only where a retry can succeed, and History and the row in the chat
// read one answer the same way. The real components, rendered. Made-up values.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import { MOVED_ON_TEXT, undoFromRow } from '../src/features/coach/data/appliedUndo.ts';
import { CoachActions } from '../src/features/coach/data/CoachActions.ts';

const stubs = here('./coach-undo-stubs-5123.ts');
const specifiers = [
  '../../../shared/ui',
  '../../../shared/theme/ThemeProvider',
  '../../workouts/data/WorkoutDataProvider',
  '../CoachProvider',
  './CoachWidget',
  './CoachChartPart',
];
const history = here('../../src/features/coach/components/CoachHistory.tsx');
const message = here('../../src/features/coach/components/CoachMessage.tsx');
const dom = await loadDom([
  { from: history, to: stubs, specifiers },
  { from: message, to: stubs, specifiers },
]);
const { CoachHistory } = await import(history);
const { CoachMessage } = await import(message);
const { answer, change } = await import(stubs);

const refused = (status: number, over: Partial<ApiError> = {}) => Object.assign(new ApiError(status), over);
const gone = () => refused(404, { validation: true, serverMessage: 'Not found' });
const ANSWERS: [string, unknown, 'moved' | 'failed'][] = [
  ['404 the server wrote', gone(), 'moved'],
  ['404 from a proxy', refused(404), 'failed'],
  ['409', refused(409), 'moved'],
  ['409 busy', refused(409, { busy: true }), 'failed'],
  ['offline', new TypeError('Network request failed'), 'failed'],
  ['timed out', Object.assign(new Error('Aborted'), { name: 'AbortError' }), 'failed'],
  ['408', refused(408), 'failed'],
  ['429', refused(429), 'failed'],
  ['500', refused(500), 'failed'],
  ['503', refused(503), 'failed'],
  ['400', refused(400, { validation: true, serverMessage: 'Another injury in this area is active' }), 'failed'],
];
const fail = (error: unknown) => async () => Promise.reject(error);

test('each status, through the shared reading', async () => {
  for (const [name, error, kind] of ANSWERS) {
    const verdict = await undoFromRow({ undo: fail(error) }, change.id);
    assert.equal(verdict.kind, kind, name);
    if (kind === 'moved') assert.equal((verdict as { text: string }).text, MOVED_ON_TEXT, name);
  }
});

test('“Already undone” is a success: the history row is marked undone and everything is read again', async () => {
  const run = async (error: unknown) => {
    const saved: { changes: { undoneAt: string | null }[] }[] = [];
    let changed = 0;
    const resources = {
      connection: { post: fail(error) },
      state: () => ({ data: { changes: [change], threads: [] } }),
      replace: async (_spec: unknown, value: (typeof saved)[number]) => void saved.push(value),
      invalidate: () => {},
      refreshVisible: async () => {},
    };
    const actions = new CoachActions(resources as never, () => changed++);
    const verdict = await undoFromRow(actions, change.id);
    return { verdict, saved, changed };
  };
  const done = await run(refused(400, { validation: true, serverMessage: 'Already undone' }));
  assert.deepEqual(done.verdict, { kind: 'done' });
  assert.ok(done.saved[0].changes[0].undoneAt);
  assert.equal(done.changed, 1);
  const other = await run(refused(400, { validation: true, serverMessage: 'Another reason' }));
  assert.equal(other.verdict.kind, 'failed');
  assert.equal(other.saved.length, 0);
});

const page = () => (globalThis as unknown as { document: { body: { textContent: string; querySelectorAll(s: string): ArrayLike<{ textContent: string }> } } }).document.body;
const buttons = () => Array.from(page().querySelectorAll('button'), (b) => b.textContent);
let n = 0;
async function pressUndo(element: unknown, error: unknown) {
  answer.undo = fail(error);
  await dom.act(() => dom.root.render(element));
  await dom.click('Undo');
}

test('History: no button after a 404, “Retry undo” after an answer that can pass', async () => {
  const view = () => dom.h(CoachHistory, { key: ++n, onOpen: () => {}, onNew: () => {}, opening: false });
  await pressUndo(view(), gone());
  assert.deepEqual(buttons(), ['New conversation']);
  assert.ok(page().textContent.includes(MOVED_ON_TEXT));
  await pressUndo(view(), refused(429));
  assert.deepEqual(buttons(), ['Retry undo', 'New conversation']);
});

test('the row in the chat: no button after a 404, a button after an answer that can pass', async () => {
  const row = () =>
    dom.h(CoachMessage, {
      key: ++n,
      message: {
        id: 'a',
        role: 'assistant',
        parts: [{ type: 'tool-proposeChange', toolCallId: 'c', state: 'output-available', input: {}, output: { status: 'applied', summary: change.summary, changeId: change.id } }],
      },
      live: false,
      onResult: () => {},
      onOpen: () => {},
      onReopen: () => {},
      onUndone: () => {},
      onReview: () => {},
      onNavigate: () => {},
    });
  await pressUndo(row(), gone());
  assert.deepEqual(buttons(), []);
  assert.ok(page().textContent.includes(MOVED_ON_TEXT));
  await pressUndo(row(), refused(429));
  assert.deepEqual(buttons(), ['Undo']);
});
