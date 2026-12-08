import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4347 item 8. A wrapped line of About's change list sat flush under its dot. The marker is its own
// fixed-width cell now, and the text a separate cell that takes the rest of the row.
const component = here('../../src/shared/ui/BulletRow.tsx');
const stubs = here('./bullet-row-stubs.ts');
const dom = await loadDom([
  { from: component, to: stubs, specifiers: ['react-native', './AppText', '../theme/ThemeProvider'] },
]);
const { BulletRow } = await import(component);

test('the marker and the text are separate cells, the marker fixed and the text flexible', async () => {
  await dom.act(async () => dom.root.render(dom.h(BulletRow, { text: 'A long change that wraps' })));
  const cells = [...document.querySelectorAll('#root > div > span')];
  assert.equal(cells.length, 2);
  assert.equal(cells[0].textContent, '·');
  assert.ok('width' in JSON.parse(cells[0].getAttribute('data-style')!));
  assert.equal(cells[1].textContent, 'A long change that wraps');
  assert.equal(JSON.parse(cells[1].getAttribute('data-style')!).flex, 1);
});

test('About draws its change list through BulletRow, not a dot typed into the text', async () => {
  const source = await readFile(
    new URL('../src/features/settings/screens/AboutScreen.tsx', import.meta.url),
    'utf8',
  );
  assert.equal((source.match(/<BulletRow /g) ?? []).length, 2);
  assert.doesNotMatch(source, /· \{change\}/);
});
