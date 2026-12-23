import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leave, newPhone, opened, press, search, showHub, text } from './fixtures/trials-hub-screen-4925.ts';
import { TRIALS_KEY } from '../src/features/trials/data/trial-state.ts';

// #4612: the real hub over a real local store draws the row for what was typed about a moved Trial.
const record = { on: false, lastOpened: null, verdict: null, note: 'a made-up note' };

test('with a note on a moved Trial the hub ends with its row; without one there is none', async () => {
  await newPhone();
  await showHub();
  assert.doesNotMatch(text(), /Notes from Trials that moved/);
  await leave();
  const storage = await newPhone();
  await storage.set(TRIALS_KEY, JSON.stringify({ 'program-sheet': record }));
  await showHub();
  assert.match(text(), /Notes from Trials that moved.*Program sheet.*a made-up note.*Every Trial is off/);
  await leave();
});

test('a search for a moved Trial shows one result that says where it went and opens it', async () => {
  for (const [query, name, place] of [['movement', 'Movement balance', 'health-training'], ['program sheet', 'Program sheet', 'programs']] as const) {
    await newPhone();
    await showHub();
    await search(query);
    assert.match(text(), new RegExp(`${name}Moved to `));
    opened.length = 0;
    const row = [...(globalThis as any).document.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label')?.startsWith(`${name}. Moved to`));
    assert.equal(row.length, 1);
    await press(row[0]);
    assert.deepEqual(opened, [place]);
    await leave();
  }
});
