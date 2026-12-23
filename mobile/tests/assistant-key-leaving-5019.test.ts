import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #5019: the real Sheet has already hidden itself when it reports a close, so asking before the key
// is lost means presenting it again.
const addSheet = here('../../src/features/settings/components/AddAssistantSheet.tsx');
const stubs = here('./assistant-sheet-stubs-5019.ts');
const dom = await loadDom([
  { from: addSheet, to: stubs, specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', 'expo-clipboard'] },
  // Listed first: the shared stand-in's close button does nothing when pressed.
  { from: here('../../src/shared/ui/Sheet.tsx'), to: stubs, specifiers: ['./IconButton'] },
  {
    from: here('../../src/shared/ui/Sheet.tsx'),
    to: here('./sheet-dom-stubs.ts'),
    specifiers: [
      './ReorderScrollView',
      './AppText',
      './Stack',
      './useReducedMotion',
      '../../integrations/feedback/haptics',
      '../theme/ThemeProvider',
      'react-native-safe-area-context',
    ],
  },
]);
const { AddAssistantSheet } = await import(addSheet);
const { field } = await import('./fixtures/assistant-stubs-5019.ts');

const KEY = `tai_ro_${'a'.repeat(43)}`;
const doc = () => (globalThis as unknown as { document: Document }).document;
const text = () => doc().body.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(600));
const press = async (find: (b: Element) => boolean) => {
  const target = [...doc().querySelectorAll('button, [role=button]')].find(find) as HTMLElement | undefined;
  assert.ok(target, 'button not found');
  await dom.act(async () => target.click());
  await settle();
};
const named = (label: string) => (b: Element) => b.textContent === label || b.getAttribute('aria-label') === label;

after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('the close button asks before an uncopied key is lost, and Stay brings the key back', async () => {
  const closed: unknown[] = [];
  const reader = { origin: 'https://app.example.test', post: async () => ({ key: KEY, id: '9' }) };
  await dom.act(async () =>
    dom.root.render(
      dom.h(AddAssistantSheet, { reader, onClose: (id?: string) => closed.push(id), onMade() {}, onAnswerLost() {} }),
    ),
  );
  await settle();
  await dom.act(async () => field.type('Laptop'));
  await press(named('Make a key'));
  assert.ok(text().includes(KEY));
  for (let round = 0; round < 2; round++) {
    await press(named('Close dialog'));
    assert.ok(text().includes('Leave without copying?'), `presented again, round ${round}`);
    await press(named('Stay'));
    assert.ok(text().includes(KEY));
  }
  await press(named('Close dialog'));
  await press(named('Leave'));
  assert.deepEqual(closed, ['9']);
});
