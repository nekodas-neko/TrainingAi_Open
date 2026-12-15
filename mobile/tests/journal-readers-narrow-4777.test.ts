import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import {
  selectBusy,
  selectController,
  selectMessage,
  selectSaveStatus,
} from '../src/features/workouts/logging/journal-selectors.ts';
import { loggingFixture } from './logging-fixture.ts';

// #4777 item 2: the logging screen's journal readers take one flag or the controller. The six
// components below read the whole journal on main, so every publish (a logged set, a save-status
// flip) re-rendered all of them. The source check pins which hook each uses; the probes run the
// selectors each uses against a real store under react-dom.
const components = '../src/features/workouts/components/';
const readers: Record<string, string[]> = {
  'SetEntry.tsx': ['selectBusy', 'selectController'],
  'LoadSuggestion.tsx': ['selectBusy', 'selectController'],
  'WorkoutClocks.tsx': ['selectBusy', 'selectController'],
  'WorkoutSaveNotice.tsx': ['selectController', 'selectMessage', 'selectSaveStatus'],
  'InjuryControls.tsx': ['selectController'],
};

test('the logging screen readers no longer read the whole journal', () => {
  for (const [file, selectors] of Object.entries(readers)) {
    const source = readFileSync(new URL(components + file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /useWorkoutJournal\b/, `${file} reads the whole journal`);
    assert.match(source, /useJournalSelector/, `${file} uses a selector`);
    for (const name of selectors) assert.match(source, new RegExp(name), `${file} uses ${name}`);
  }
});

const provider = here('../../src/features/workouts/logging/WorkoutJournalProvider.tsx');
const dom = await loadDom([
  {
    from: provider,
    to: here('./journal-provider-stubs.ts'),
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
const { WorkoutJournalStateProvider, useJournalSelector } = await import(provider);
const memory = new Map<string, string>();
const storage = {
  get: async (key: string) => memory.get(key) ?? null,
  set: async (key: string, value: string) => void memory.set(key, value),
  remove: async (key: string) => void memory.delete(key),
};
const f = loggingFixture();
const store = new WorkoutJournalStore(storage, f.connection, f.uuid, () => 1_800_000_000_000);
const publish = (patch: object) => (store as unknown as { publish(p: object): void }).publish(patch);

const renders: Record<string, number> = {};
function probe(name: string, select: (s: never, c: never) => unknown) {
  renders[name] = 0;
  return function Probe() {
    useJournalSelector(select as never);
    renders[name]++;
    return null;
  };
}
const Busy = probe('busy', selectBusy as never);
const Status = probe('status', selectSaveStatus as never);
const Message = probe('message', selectMessage as never);
const Controller = probe('controller', selectController as never);
after(async () => {
  await dom.act(async () => (dom.root as unknown as { unmount(): void }).unmount());
});

test('each reader re-renders only for the flag it reads', async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(
        WorkoutJournalStateProvider,
        { controller: store },
        dom.h(Busy),
        dom.h(Status),
        dom.h(Message),
        dom.h(Controller),
      ),
    ),
  );
  await dom.act(async () => dom.wait(20));
  let before = { ...renders };
  await dom.act(async () => publish({ syncing: true }));
  await dom.act(async () => publish({ syncing: false, kept: [] }));
  assert.deepEqual(renders, before, 'a syncing publish renders none');

  before = { ...renders };
  await dom.act(async () => publish({ busy: true }));
  assert.equal(renders.busy - before.busy, 1);
  assert.equal(renders.status - before.status, 0);
  assert.equal(renders.message - before.message, 0);
  assert.equal(renders.controller - before.controller, 0, 'the controller reader never renders');

  before = { ...renders };
  await dom.act(async () => publish({ saveStatus: 'error', message: 'x' }));
  assert.equal(renders.status - before.status, 1);
  assert.equal(renders.message - before.message, 1);
  assert.equal(renders.busy - before.busy, 0);
  assert.equal(renders.controller - before.controller, 0);
});
