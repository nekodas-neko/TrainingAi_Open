import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NutritionStore } from '../src/features/nutrition/data/NutritionStore.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import {
  WRONG_ACCOUNT_NOTICE,
  nutritionBusy,
  recordsUnavailableCard,
} from '../src/features/nutrition/data/nutrition-status.ts';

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

// Rendered, not read as source (#4362): the card the screen mounts, with a fake store's reopen.
const cardFile = here('../../src/features/nutrition/components/NutritionRecordsCard.tsx');
const dom = await loadDom([
  { from: cardFile, to: here('./records-ui-stubs.ts'), specifiers: ['../../../shared/ui'] },
]);
const { NutritionRecordsCard } = await import(cardFile);
const mountCard = (error: string, reopen: () => Promise<unknown>) =>
  dom.act(async () => dom.root.render(dom.h(NutritionRecordsCard, { error, reopen })));
const card = () => document.querySelector('section')!;

test('the card shows Retry; pressing it shows it working until the records reopen', async () => {
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => (finish = resolve));
  let reopened = 0;
  await mountCard('Could not open saved nutrition records.', () => {
    reopened += 1;
    return waiting;
  });
  assert.equal(card().dataset.loading, 'no');
  await dom.act(async () => {
    [...document.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!.click();
  });
  assert.equal(reopened, 1);
  assert.equal(card().dataset.loading, 'yes');
  await dom.act(async () => {
    finish();
    await waiting;
  });
  assert.equal(card().dataset.loading, 'no');
});

test('the card for another account has the sentence and no button', async () => {
  await mountCard(WRONG_ACCOUNT_NOTICE, async () => {});
  assert.equal(document.querySelectorAll('button').length, 0);
  assert.match(document.body.textContent!, /Sign out and sign in again/);
});

test('Retry shows it is working while it runs (#4362)', () => {
  assert.deepEqual(recordsUnavailableCard('Could not open', false), {
    message: 'Could not open',
    action: 'Retry',
    loading: false,
  });
  assert.equal(recordsUnavailableCard('Could not open', true).loading, true);
});

test('records of another account say what to do and offer no Retry that cannot work', async () => {
  const store = make({ on: false });
  const { emptyNutrition } = await import('../src/features/nutrition/data/NutritionStore.ts');
  (store as never as { persistence: { read: () => Promise<unknown> } }).persistence.read = async () => ({
    version: 1,
    origin: connection.origin,
    userId: 'someone-else',
    data: emptyNutrition.data,
    operations: [],
    loaded: [],
    savedAt: {},
    http: [],
  });
  await store.initialize();
  const error = store.getSnapshot().error;
  assert.equal(store.getSnapshot().ready, false);
  assert.equal(error, WRONG_ACCOUNT_NOTICE);
  const card = recordsUnavailableCard(error!, true);
  assert.equal(card.action, undefined);
  assert.equal(card.loading, false);
  assert.match(card.message, /Sign out and sign in again/);
});
