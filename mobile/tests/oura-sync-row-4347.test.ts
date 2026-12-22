import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ouraSyncRow } from '../src/features/devices/data/oura.ts';

// #4347 item 7. The Oura row opens the Oura app, so it does not say "Sync now" (Data & Sync's pull
// from the server), and it does not show while Oura is not connected.
test('connected: the row says it opens Oura', () => {
  const row = ouraSyncRow(true);
  assert.equal(row?.title, 'Open Oura to sync');
  assert.match(row?.subtitle ?? '', /Opens the Oura app/);
});

test('not connected: no row', () => {
  assert.equal(ouraSyncRow(false), null);
});

// Rendered, not read as source (#4362): the component the screen mounts, with a fake `open`.
import { here, loadDom } from './fixtures/dom-harness.ts';
const rowFile = here('../../src/features/devices/components/OuraSyncRow.tsx');
const dom = await loadDom([
  { from: rowFile, to: here('./records-ui-stubs.ts'), specifiers: ['../../../shared/ui'] },
]);
const { OuraSyncRow } = await import(rowFile);
const mountRow = (connected: boolean, open: () => Promise<boolean>, onNotOpened = () => {}) =>
  dom.act(async () =>
    dom.root.render(dom.h(OuraSyncRow, { connected, open, onNotOpened })),
  );

test('rendered: not connected (a stopped grant or a failed status read) draws nothing', async () => {
  await mountRow(false, async () => true);
  assert.equal(document.getElementById('root')!.innerHTML, '');
});

test('rendered: connected draws the row, and a press that cannot open Oura says so', async () => {
  let opened = 0;
  let refused = 0;
  await mountRow(
    true,
    async () => {
      opened += 1;
      return false;
    },
    () => (refused += 1),
  );
  await dom.click('Open Oura to sync — Opens the Oura app, which sends its latest data to TrainingAi');
  assert.equal(opened, 1);
  assert.equal(refused, 1);
});
