import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import {
  selectBusy,
  selectController,
  selectJournalReady,
  selectSaveStatus,
} from '../src/features/workouts/logging/journal-selectors.ts';
import { exerciseId, loggingFixture, programId } from './logging-fixture.ts';

// #4952 item 3: the open-workout screen took the whole journal, so every busy and saveStatus publish
// re-rendered it. The source check pins what the two screens read; the probes below subscribe the
// way they now do (and the way they did on main) to a real store under react-dom, count renders
// per logged set, and show the save-status reader still follows the status.
const screens = '../src/features/workouts/screens/';
test('the two workout screens no longer read the whole journal', () => {
  for (const file of ['GuidedWorkoutScreen.tsx', 'WorkoutLogScreen.tsx']) {
    const source = readFileSync(new URL(screens + file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /useWorkoutJournal\b/, `${file} reads the whole journal`);
    assert.match(source, /useJournalSelector/, `${file} uses a selector`);
  }
  const guided = readFileSync(new URL(screens + 'GuidedWorkoutScreen.tsx', import.meta.url), 'utf8');
  assert.match(guided, /selectSaveStatus/, 'the minimize button still follows the save status');
  const log = readFileSync(new URL(screens + 'WorkoutLogScreen.tsx', import.meta.url), 'utf8');
  assert.match(log, /getSnapshot\(\)\.saveStatus/, 'the close handler reads the status at the tap');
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
const { WorkoutJournalStateProvider, useJournalSelector, useWorkoutJournal } =
  await import(provider);
const memory = new Map<string, string>();
const storage = {
  get: async (key: string) => memory.get(key) ?? null,
  set: async (key: string, value: string) => void memory.set(key, value),
  remove: async (key: string) => void memory.delete(key),
};
const f = loggingFixture();
const store = new WorkoutJournalStore(storage, f.connection, f.uuid, () => 1_800_000_000_000);
const publish = (patch: object) => (store as unknown as { publish(p: object): void }).publish(patch);

const renders = { before: 0, screen: 0, minimize: 0 };
let minimizeSeen = '';
// On main: the whole context.
function ScreenBefore() {
  useWorkoutJournal();
  renders.before++;
  return null;
}
// Now: the controller, `busy`, and the open workout; the status lives in the leaf.
const workoutId = () => store.getSnapshot().data.workouts[0]?.id;
function ScreenAfter() {
  useJournalSelector(selectController);
  useJournalSelector(selectJournalReady);
  useJournalSelector(selectBusy);
  useJournalSelector((s: { data: { workouts: { id: string }[] } }) =>
    s.data.workouts.find((w) => w.id === workoutId()),
  );
  renders.screen++;
  return dom.h(MinimizeLeaf);
}
function MinimizeLeaf() {
  minimizeSeen = useJournalSelector(selectSaveStatus);
  renders.minimize++;
  return null;
}
after(async () => {
  await dom.act(async () => (dom.root as unknown as { unmount(): void }).unmount());
});

// A publish of the busy flag still renders the screen (its buttons wait on it), so a logged set is
// two renders on both: the tap and the settle. The saving and saved status flips are what went.
test('logging a set, typing reps and a sync flag render the screen no more than on main', async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(WorkoutJournalStateProvider, { controller: store }, dom.h(ScreenBefore), dom.h(ScreenAfter)),
    ),
  );
  await dom.act(async () => dom.wait(20));
  await dom.act(async () => {
    await store.start(f.session, programId);
  });
  await dom.act(async () => dom.wait(20));
  const id = workoutId()!;
  const sets = store.getSnapshot().data.workouts[0].exercises[0].sets;
  const count = async (run: () => Promise<unknown>) => {
    const start = { ...renders };
    await dom.act(async () => {
      await run();
    });
    await dom.act(async () => dom.wait(20));
    return { main: renders.before - start.before, now: renders.screen - start.screen };
  };
  const logged = await count(() => store.recordSet(id, exerciseId, sets[0].id));
  const typed = await count(() => store.updateSet(id, exerciseId, sets[1].id, 'reps', '8'));
  const synced = await count(async () => {
    publish({ syncing: true });
    publish({ syncing: false });
  });
  console.log(`renders: log set ${JSON.stringify(logged)}, type reps ${JSON.stringify(typed)}, sync ${JSON.stringify(synced)}`);
  assert.ok(logged.now <= logged.main);
  assert.ok(typed.main >= 2 && typed.now === 1, 'a keystroke renders the screen once');
  assert.ok(synced.main >= 1 && synced.now === 0, 'a sync renders the screen not at all');
});

test('a save-status publish leaves the screen alone and the minimize leaf follows it', async () => {
  const start = { ...renders };
  await dom.act(async () => publish({ saveStatus: 'saving' }));
  assert.equal(renders.screen - start.screen, 0, 'the screen did not render');
  assert.equal(renders.minimize - start.minimize, 1);
  assert.equal(minimizeSeen, 'saving');
  await dom.act(async () => publish({ saveStatus: 'error' }));
  assert.equal(minimizeSeen, 'error');
  await dom.act(async () => publish({ saveStatus: 'saved' }));
  assert.equal(minimizeSeen, 'saved');
  assert.equal(renders.screen - start.screen, 0);
});
