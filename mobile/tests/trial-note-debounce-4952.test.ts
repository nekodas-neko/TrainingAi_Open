import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createNoteSaver, NOTE_SAVE_DELAY_MS } from '../src/features/trials/data/note-saver.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4952 item 6: a Trial note is written when typing pauses, and at once on every way out. The saver
// is tested alone (the flush paths directly, the debounce by waiting real time once); the field is
// rendered under react-dom with a stand-in text box to prove each way out writes the newest text.
test('the saver writes the newest text once, after typing pauses', async () => {
  const written: string[] = [];
  const saver = createNoteSaver((text) => written.push(text));
  saver.type('a');
  saver.type('ab');
  saver.type('abc');
  assert.deepEqual(written, [], 'nothing is written while typing');
  assert.equal(saver.waiting, true);
  await new Promise((resolve) => setTimeout(resolve, NOTE_SAVE_DELAY_MS + 150));
  assert.deepEqual(written, ['abc'], 'one write, of the last text');
  assert.equal(saver.waiting, false);
});

test('flush writes the waiting text now, once, and nothing when none is waiting', () => {
  const written: string[] = [];
  const saver = createNoteSaver((text) => written.push(text), 60_000);
  saver.flush();
  assert.deepEqual(written, []);
  saver.type('kept');
  saver.flush();
  saver.flush();
  assert.deepEqual(written, ['kept']);
  // Clearing the box is a note too: an empty string is written, not skipped.
  saver.type('');
  saver.flush();
  assert.deepEqual(written, ['kept', '']);
});

const component = here('../../src/features/trials/components/TrialNote.tsx');
const dom = await loadDom([
  { from: component, to: here('./trial-note-stubs.ts'), specifiers: ['../../../shared/ui'] },
]);
const { TrialNote } = await import(component);
const { field } = await import('./fixtures/trial-note-stubs.ts');
const saves: string[] = [];
const mount = (extra: Record<string, unknown> = {}) =>
  dom.act(async () => dom.root.render(dom.h(TrialNote, { name: 'Made-up trial', saved: '', onSave: (t: string) => saves.push(t), ...extra })));
const type = (text: string) => dom.act(async () => field.props.onChangeText(text));
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('typing shows at once and writes nothing yet', async () => {
  saves.length = 0;
  await mount();
  await type('hel');
  await type('hello');
  assert.equal(field.props.value, 'hello');
  assert.deepEqual(saves, []);
});

test('blur writes the text at once', async () => {
  await dom.act(async () => field.props.onBlur());
  assert.deepEqual(saves, ['hello']);
});

test('typing then leaving the screen at once writes the text', async () => {
  saves.length = 0;
  await mount();
  await type('left in a hurry');
  await dom.act(async () => dom.root.render(null));
  assert.deepEqual(saves, ['left in a hurry']);
});

test('typing then sending the app to the background writes the text', async () => {
  saves.length = 0;
  await mount();
  await type('before the call');
  assert.deepEqual(saves, []);
  Object.defineProperty(globalThis.document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  await dom.act(async () => globalThis.document.dispatchEvent(new globalThis.window.Event('visibilitychange')));
  assert.deepEqual(saves, ['before the call']);
  Object.defineProperty(globalThis.document, 'visibilityState', { configurable: true, get: () => 'visible' });
  await dom.act(async () => dom.root.render(null));
  assert.deepEqual(saves, ['before the call'], 'nothing is written twice');
});

test('typing then switching the Trial off writes the note first, through the card\'s flush', async () => {
  saves.length = 0;
  const flushRef = { current: null as null | (() => void) };
  await mount({ flushRef });
  await type('typed before the switch');
  const order: string[] = [];
  // What the card's switch does: flush the note, then change the Trial.
  saves.push = ((text: string) => (order.push(`note:${text}`), 1)) as never;
  flushRef.current?.();
  order.push('switch off');
  assert.deepEqual(order, ['note:typed before the switch', 'switch off']);
  await dom.act(async () => dom.root.render(null));
});

test('the card flushes the note before its switch, Open and verdict change the Trial', () => {
  const source = readFileSync(new URL('../src/features/trials/components/TrialCard.tsx', import.meta.url), 'utf8');
  assert.match(source, /flushRef=\{flushNote\}/);
  for (const handler of ['toggle', 'open', 'choose'])
    assert.match(source, new RegExp(`const ${handler} = useCallback\\([\\s\\S]*?flushNote\\.current\\?\\.\\(\\);`), `${handler} flushes`);
});
