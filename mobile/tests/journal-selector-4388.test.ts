import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import {
  selectActiveWorkout,
  selectJournalReady,
  selectReadyActiveWorkout,
  selectWorkouts,
} from '../src/features/workouts/logging/journal-selectors.ts';
import { exerciseId, loggingFixture, programId } from './logging-fixture.ts';

// #4388: the always-mounted readers of the journal take only what they read, through the real
// WorkoutJournalStateProvider and a real store, under react-dom in jsdom. Each probe below uses the
// selector its reader uses (journal-selectors.ts); the native leaves of the readers are not rendered.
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

const renders: Record<string, number> = {};
const seen: Record<string, unknown> = {};
function probe(name: string, select: (state: never, controller: never) => unknown) {
  renders[name] = 0;
  return function Probe() {
    seen[name] = useJournalSelector(select as never);
    renders[name]++;
    return null;
  };
}
// What every reader did before: the whole context. It shows the harness sees a status-only publish.
renders.wholeContext = 0;
function WholeContext() {
  useWorkoutJournal();
  renders.wholeContext++;
  return null;
}
const Probes = {
  // StrapProvider: the strap hold follows whether a workout is open.
  strap: probe('strap', selectActiveWorkout),
  // WidgetSync, Home's timeline and training days: the workouts list.
  widget: probe('widget', selectWorkouts),
  // PlatformProvider: the workouts and whether they have loaded.
  platformWorkouts: probe('platformWorkouts', selectWorkouts),
  platformReady: probe('platformReady', selectJournalReady),
  // WorkoutStatusSync: the open workout once the journal is ready.
  status: probe('status', selectReadyActiveWorkout),
  // Home's recommendation: the open workout.
  recommendation: probe('recommendation', selectActiveWorkout),
  // Home's screen: only the controller, to sync on refresh.
  home: probe('home', (_state: never, controller: never) => controller),
};
// The provider holds a 60 s retry interval; unmounting clears it so the process can exit.
after(async () => {
  await dom.act(async () => (dom.root as unknown as { unmount(): void }).unmount());
});
const snapshot = () => ({ ...renders });
const settle = () => dom.act(async () => dom.wait(20));

test('the readers mount against a real store and read the journal once it is ready', async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(
        WorkoutJournalStateProvider,
        { controller: store },
        dom.h(WholeContext),
        ...Object.values(Probes).map((P) => dom.h(P)),
      ),
    ),
  );
  await settle();
  assert.equal(store.getSnapshot().ready, true);
  assert.equal(seen.platformReady, true);
  assert.equal(seen.status, null);
  assert.equal(seen.home, store);
});

test('starting a workout reaches the strap, the status notification and Home', async () => {
  await dom.act(async () => {
    await store.start(f.session, programId);
  });
  await settle();
  const active = store.getSnapshot().data.workouts[0];
  assert.equal(seen.strap, active, 'the strap session starts');
  assert.equal(seen.status, active, 'the notification starts');
  assert.equal(seen.recommendation, active);
  assert.equal((seen.widget as unknown[]).length, 1);
  assert.equal((seen.platformWorkouts as unknown[]).length, 1);
});

test('logging a set reaches the widget, alerts and calendar once, and not the controller reader', async () => {
  const set = store.getSnapshot().data.workouts[0].exercises[0].sets[0];
  const id = store.getSnapshot().data.workouts[0].id;
  const before = snapshot();
  await dom.act(async () => {
    await store.recordSet(id, exerciseId, set.id);
  });
  await settle();
  const logged = store.getSnapshot().data.workouts[0];
  assert.notEqual(logged.exercises[0].sets[0].completedAt, null);
  for (const name of ['widget', 'platformWorkouts', 'strap', 'status', 'recommendation']) {
    assert.equal(renders[name] - before[name], 1, `${name} rendered once for one recordSet`);
  }
  assert.equal(seen.widget, store.getSnapshot().data.workouts, 'the widget has the logged set');
  assert.equal(renders.platformReady - before.platformReady, 0);
  assert.equal(renders.home - before.home, 0);
});

test('a busy, saving or syncing flip alone re-renders none of them', async () => {
  const before = snapshot();
  const inner = store as unknown as { publish: (patch: object) => void };
  await dom.act(async () => {
    inner.publish({ busy: true, saveStatus: 'saving' });
    inner.publish({ busy: false, saveStatus: 'saved', syncing: true });
    inner.publish({ syncing: false, message: 'x' });
    inner.publish({ message: null });
  });
  await settle();
  const { wholeContext, ...readers } = snapshot();
  const { wholeContext: wholeBefore, ...readersBefore } = before;
  assert.deepEqual(readers, readersBefore);
  assert.ok(wholeContext > wholeBefore, 'the whole-context reader does re-render');
});

test('an edit made to a set re-renders the workouts readers once, however many flips it makes', async () => {
  const workout = store.getSnapshot().data.workouts[0];
  const next = workout.exercises[0].sets[1];
  const before = snapshot();
  await dom.act(async () => {
    await store.updateSet(workout.id, exerciseId, next.id, 'weight', '64');
  });
  await settle();
  assert.equal(renders.widget - before.widget, 1);
  assert.equal(renders.strap - before.strap, 1);
  assert.equal(renders.platformReady - before.platformReady, 0);
});
