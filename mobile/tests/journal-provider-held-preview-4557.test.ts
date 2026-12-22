// #4557 fix round: the reader WorkoutJournalProvider hands the journal store.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

const provider = here('../../src/features/workouts/logging/WorkoutJournalProvider.tsx');
const stubs = here('./journal-provider-stubs-4557.ts');
const dom = await loadDom([
  {
    from: provider,
    specifiers: [
      '../../../core/storage/StorageProvider',
      '../../account/AccountProvider',
      '../WorkoutProvider',
      './WorkoutJournalStore',
      '../data/WorkoutDataProvider',
      'expo-crypto',
      '../../../core/sync/resume',
    ],
    to: stubs,
  },
]);
const { WorkoutJournalProvider } = await import(provider);
const { built, world } = await import(stubs);
const { sessionPreparationSpec } = await import(here('../../src/features/workouts/data/models.ts'));

const resourcesHolding = (label: string) => {
  const asked: unknown[] = [];
  return { asked, label, heldGoodCopy: (spec: unknown) => (asked.push(spec), { label }) };
};
// The provider keeps a retry timer while mounted; unmount so the run can end.
after(() => dom.act(async () => dom.root.render(null)));
const render = () => dom.act(async () => dom.root.render(dom.h(WorkoutJournalProvider, {}, null)));
const reader = () => (built[built.length - 1].args[5] as { heldPreview: (s: string, d: boolean) => unknown }).heldPreview;

test('the reader returns the account\'s own held copy and follows the deload flag', async () => {
  const mine = resourcesHolding('mine');
  world.connection = { origin: 'o', userId: 'u' };
  world.resources = mine;
  await render();
  assert.deepEqual(reader()('session-one', false), { label: 'mine' });
  assert.deepEqual(reader()('session-one', true), { label: 'mine' });
  assert.deepEqual(mine.asked[0], sessionPreparationSpec('session-one', false));
  assert.deepEqual(mine.asked[1], sessionPreparationSpec('session-one', true));
});

test('with no resources the reader answers null', async () => {
  world.resources = null;
  world.connection = { origin: 'o', userId: 'u2' };
  await render();
  assert.equal(reader()('session-one', false), null);
});

test('the store is rebuilt when the account\'s resources change, and reads the new ones', async () => {
  world.connection = { origin: 'o', userId: 'u3' };
  world.resources = resourcesHolding('first');
  await render();
  const count = built.length;
  world.resources = resourcesHolding('second');
  await render();
  assert.equal(built.length, count + 1, 'a new store for the new resources');
  assert.deepEqual(reader()('session-one', false), { label: 'second' });
});
