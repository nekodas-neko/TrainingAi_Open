// #5102 review: when the Workout tab offers an empty workout. The REAL screen, fed catalogs made by
// the real builder and read back by the real saved-copy reader. Made-up data.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { buildCatalog, readSavedCatalog } from '../src/features/workouts/catalog.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { workoutFixture } from './workout-fixture.ts';

const screen = here('../../src/features/workouts/screens/WorkoutScreen.tsx');
const stubs = here('./workout-screen-stubs-5102.ts');
const dom = await loadDom([
  {
    from: screen,
    to: stubs,
    specifiers: ['../../../shared/ui', '../../../shared/theme/ThemeProvider', '../WorkoutProvider',
      '../logging/WorkoutJournalProvider', '../components/SessionSelectionCard',
      '../components/TrainingSyncNotice', '../data/WorkoutDataProvider',
      '../../account/components/SignIn'],
  },
]);
const { WorkoutScreen } = await import(screen);
const { given } = await import(stubs);
after(async () => {
  await dom.act(async () => (dom.root as unknown as { unmount(): void }).unmount());
});

const identity = { origin: 'https://example.test', userId: 'user-1' };
const next = { isRestDay: false, reason: 'No active program configured' };
const none = { exercises: [], sessions: [] };
const build = (meta: object) => buildCatalog(meta, next, {}, identity, 0);
const saved = (catalog: object) => readSavedCatalog(JSON.stringify(catalog), identity)!;

async function offered(catalog: unknown) {
  given.catalog = catalog;
  given.secondary = null;
  await dom.act(async () => dom.root.render(dom.h(WorkoutScreen, { key: Math.random() })));
  assert.notEqual(given.secondary, null, 'the no-program card is drawn');
  return given.secondary;
}

test('no program and a server that takes one offers it, saved for offline use too', async () => {
  const told = build({ ...none, emptyWorkouts: true });
  assert.equal(await offered(told), 'Start an empty workout');
  assert.equal(await offered(saved(told)), 'Start an empty workout');
});

test('a program, an old answer and an old saved copy each hide it', async () => {
  const f = workoutFixture();
  const program = buildCatalog({ ...f.meta, emptyWorkouts: true }, f.next, f.all, f.reader, 0);
  assert.ok(program.program);
  // With no session to show, a program still gets the card, and no button on it.
  const bare = { ...program, program: { ...program.program, sessions: [] }, emptyWorkouts: true };
  assert.equal(await offered(bare), undefined);
  assert.equal(await offered(build(none)), undefined, 'an answer without the flag');
  const { emptyWorkouts: _, ...old } = build({ ...none, emptyWorkouts: true });
  assert.equal(await offered(saved(old)), undefined, 'a copy saved before the flag');
});
