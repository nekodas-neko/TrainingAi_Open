import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NutritionStore } from '../src/features/nutrition/data/NutritionStore.ts';
import { nutritionBusy } from '../src/features/nutrition/data/nutrition-status.ts';

// #4347 item 2. When the saved records cannot be opened the store publishes the error but never
// `ready`; the status counted not-ready as busy (so the message hid) and the screen kept a skeleton.
const connection = { origin: 'https://example.com', userId: 'one', timezone: 'Australia/Brisbane' };
const make = (failing: { on: boolean }) =>
  new NutritionStore(
    {
      get: async () => {
        if (failing.on) throw new Error('storage unavailable');
        return null;
      },
      set: async () => {},
      remove: async () => {},
    } as never,
    connection as never,
    () => '00000000-0000-4000-8000-000000000001',
  );

test('not ready and in error is not busy, so the error can show', () => {
  const base = { syncing: false, loading: [], ready: false, error: null };
  assert.equal(nutritionBusy(base), true, 'still opening');
  assert.equal(nutritionBusy({ ...base, error: 'Could not open' }), false, 'failed to open');
  assert.equal(nutritionBusy({ ...base, ready: true }), false, 'ready and idle');
  assert.equal(nutritionBusy({ ...base, ready: true, syncing: true }), true, 'syncing');
  assert.equal(nutritionBusy({ ...base, ready: true, loading: ['logs'] }), true, 'loading');
});

test('a failed open leaves an error and not ready; Retry opens it and clears the error', async () => {
  const failing = { on: true };
  const store = make(failing);
  await store.initialize();
  assert.equal(store.getSnapshot().ready, false);
  assert.match(store.getSnapshot().error ?? '', /Could not open saved nutrition records/);
  failing.on = false;
  await store.initialize();
  assert.equal(store.getSnapshot().ready, true);
  assert.equal(store.getSnapshot().error, null);
});

test('the screen shows a Retry card for a failed open instead of the skeleton', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(
    new URL('../src/features/nutrition/screens/NutritionScreen.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /!n\.ready && n\.error \? \(\s*<StateCard\s+error/);
  assert.match(source, /n\.store\?\.initialize\(\)/);
});
