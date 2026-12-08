import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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

test('the screen draws the row only from ouraSyncRow', async () => {
  const source = await readFile(
    new URL('../src/features/devices/screens/OuraScreen.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /\{syncRow && \(/);
  assert.doesNotMatch(source, /title="Sync now"/);
});
