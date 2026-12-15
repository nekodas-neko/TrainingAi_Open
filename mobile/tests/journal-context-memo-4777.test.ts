import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { loggingFixture } from './logging-fixture.ts';

// #4777 item 1: the journal provider's parent re-renders on every workout-context publish. The
// context value must stay the same object while the journal itself has not changed, so a reader of
// the whole context does not re-render. Real provider and store under react-dom in jsdom.
const provider = here('../../src/features/workouts/logging/WorkoutJournalProvider.tsx');
const stubs = here('./journal-provider-stubs.ts');
const dom = await loadDom([
  {
    from: provider,
    to: stubs,
    specifiers: [
      'expo-crypto',
      '../../../core/storage/StorageProvider',
      '../../account/AccountProvider',
      '../WorkoutProvider',
      '../data/WorkoutDataProvider',
      '../../../core/sync/resume',
    ],
  },
]);
const { WorkoutJournalStateProvider, useWorkoutJournal } = await import(provider);

const memory = new Map<string, string>();
const storage = {
  get: async (key: string) => memory.get(key) ?? null,
  set: async (key: string, value: string) => void memory.set(key, value),
  remove: async (key: string) => void memory.delete(key),
};
const f = loggingFixture();
const store = new WorkoutJournalStore(storage, f.connection, f.uuid, () => 1_800_000_000_000);

let readerRenders = 0;
function Reader() {
  useWorkoutJournal();
  readerRenders++;
  return null;
}
// What WorkoutJournalProvider does when the workout context publishes: it renders again with the
// same controller and the same children element.
let bump: () => void = () => {};
const children = dom.h(Reader);
function Parent() {
  const React = (globalThis as unknown as { __react: typeof import('react') }).__react;
  const [, set] = React.useState(0);
  bump = () => set((n: number) => n + 1);
  return dom.h(WorkoutJournalStateProvider, { controller: store }, children);
}
after(async () => {
  await dom.act(async () => (dom.root as unknown as { unmount(): void }).unmount());
});

test('a provider re-render with an unchanged journal does not re-render its readers', async () => {
  (globalThis as unknown as { __react: unknown }).__react = await import('react');
  await dom.act(async () => dom.root.render(dom.h(Parent)));
  await dom.act(async () => dom.wait(20));
  const before = readerRenders;
  for (let i = 0; i < 5; i++) await dom.act(async () => bump());
  assert.equal(readerRenders - before, 0, 'five parent renders, no reader render');
});

test('a journal publish still re-renders the reader', async () => {
  const before = readerRenders;
  const inner = store as unknown as { publish: (patch: object) => void };
  await dom.act(async () => inner.publish({ busy: true }));
  assert.equal(readerRenders - before, 1);
});
