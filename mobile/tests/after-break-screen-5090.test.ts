// #5090 review: what Home was told reaches the session screen. The REAL SessionScreen, its real
// preparation and the real useBreakChoice over a real HomeStore and real resources. Made-up data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { HomeStore } from '../src/features/home/data/HomeStore.ts';
import { BREAK_CHOICE_PREFIX, breakChoiceKey, breakChoiceOf } from '../src/features/home/data/after-break.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { loggingFixture, sessionId } from './logging-fixture.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

const screen = here('../../src/features/workouts/screens/SessionScreen.tsx');
const choiceHook = here('../../src/features/home/data/useBreakChoice.ts');
const provider = here('../../src/features/workouts/data/WorkoutDataProvider.tsx');
const stubs = here('./break-screen-stubs-5090.ts');
const dom = await loadDom([
  {
    from: screen,
    to: stubs,
    specifiers: ['../../../shared/ui', '../WorkoutProvider', '../logging/WorkoutJournalProvider',
      '../components/ExercisePreviewCard', '../components/StartWorkoutCard',
      '../components/SessionExerciseList', '../components/WorkoutLayout',
      '../components/PrescriptionControls', '../components/ExerciseHistory',
      '../../coach/components/LiftCoachMenu', '../../account/components/SignIn'],
  },
  {
    from: choiceHook,
    to: stubs,
    specifiers: ['../../health/data/HealthDataProvider', '../../workouts/WorkoutProvider',
      '../../workouts/logging/WorkoutJournalProvider', './HomeProvider'],
  },
  {
    from: provider,
    to: here('./reads-on-return-stubs.ts'),
    specifiers: ['expo-crypto', '../../account/AccountProvider',
      '../../../core/storage/StorageProvider', '../WorkoutProvider'],
  },
]);
const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { WorkoutResourcesProvider } = await import(provider);
const { SessionScreen } = await import(screen);
const { given } = await import(stubs);
const { world } = await import(here('./after-break-stubs-5090.ts'));

const prescribed = {
  state: {
    phase: 'deload', prescriptionStatus: 'auto_applied',
    prescription: { phase: 'deload', phaseAction: 'deload_recommended', deload: true, exercises: [],
      reasoning: 'Made-up.', estimatedSessionDurationMin: 40 },
  },
};

async function open(t: { after(fn: () => unknown): void }, choice: 'lighter' | 'full', plan?: unknown) {
  const db = sqliteFixture();
  t.after(() => dom.act(async () => dom.root.render(null)));
  t.after(() => db.connection.close());
  const f = loggingFixture();
  const storage = (await createLocalStorage(db.database)).account(f.connection.origin, 'user-one');
  const deloaded = structuredClone(f.response) as any;
  deloaded.exercises.forEach((exercise: any) => (exercise.deloaded = true));
  const connection = {
    ...f.connection,
    get: async (path: string, query?: Record<string, string>) => {
      if (path.startsWith('/api/ai-periodization/')) return plan ?? {};
      if (path !== '/api/workout-data') return [];
      return query?.aiDeload === '1' ? deloaded : f.response;
    },
  };
  const disk = new Map<string, string>();
  world.today = '2026-03-25';
  world.workouts = [];
  world.store = new HomeStore(
    { get: async (k: string) => disk.get(k) ?? null, set: async (k: string, v: string) => void disk.set(k, v),
      remove: async (k: string) => void disk.delete(k) } as never,
    connection as never,
    () => '10000000-0000-4000-8000-000000000009',
  );
  await world.store.initialize();
  await world.store.markOnly(BREAK_CHOICE_PREFIX, breakChoiceKey(world.today, choice));
  (globalThis as any).__screen = {
    workout: {
      signedIn: true, timezone: 'Australia/Brisbane',
      catalog: { program: { ...f.catalog.program, phaseMode: 'ai_dynamic' }, recommendation: null },
    },
    journal: { data: { workouts: [] } },
  };
  const resources = new WorkoutResources(storage, connection);
  await dom.act(async () =>
    dom.root.render(dom.h(WorkoutResourcesProvider, { resources, key: Math.random() },
      dom.h(SessionScreen, { sessionId, openAccount() {}, openWorkout() {}, closeSession() {} }))));
  await dom.act(async () => dom.wait(200));
  return () => breakChoiceOf(world.store.getSnapshot().markers, world.today);
}

test('"Lighter session" on Home starts the screen on Deload, and a change of mind is kept', async (t) => {
  const kept = await open(t, 'lighter');
  assert.equal(given.label, 'Start deload');
  assert.equal(given.options.aiDeload, true);
  assert.equal(given.disabled, false);
  await dom.click('Train full instead');
  await dom.act(async () => dom.wait(50));
  assert.equal(given.options.aiDeload, false);
  assert.equal(kept(), 'full');
});

test('"Full session" on Home keeps a prescribed deload off', async (t) => {
  const kept = await open(t, 'full', prescribed);
  assert.equal(given.label, 'Start workout');
  assert.equal(given.options.aiDeload, false);
  assert.equal(given.options.fullOverride, true);
  await dom.click('Deload today instead');
  await dom.act(async () => dom.wait(200));
  assert.equal(given.options.aiDeload, true);
  assert.equal(kept(), 'lighter');
});
