// The REAL session screen for a day Home's break question was answered (#5090): real preparation,
// useBreakChoice, HomeStore and resources; only the UI kit and the account's surroundings stand in.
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
export const dom = await loadDom([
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
    from: here('../../src/features/workouts/components/useStartedWith.ts'),
    to: stubs,
    specifiers: ['../logging/WorkoutJournalProvider'],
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
const { WorkoutResources, resourceKey } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { sessionPreparationSpec } = await import('../src/features/workouts/data/models.ts');
const { WorkoutResourcesProvider } = await import(provider);
const { SessionScreen } = await import(screen);
export const { given } = await import(stubs);
const { world } = await import(here('./after-break-stubs-5090.ts'));

export type Scene = {
  plan?: unknown;
  /** The deload read never answers. */
  slowDeload?: boolean;
  /** Edits the full read's answer before it is served. */
  rows?: (response: any) => void;
  mood?: { bodyState: string[]; soreMuscles: string[] };
  injuries?: unknown[];
  /** An hour-old copy of this read already on the phone, as an earlier look at the session leaves it. */
  saved?: ('full' | 'deload')[];
  /** Holds this read's answer until the test lets it go; `release(false)` fails it instead. */
  held?: 'full' | 'deload';
  /** A workout of this session is under way. */
  underWay?: boolean;
};

export async function open(
  t: { after(fn: () => unknown): void },
  choice: 'lighter' | 'full' | undefined,
  { plan, rows, mood, slowDeload, saved = [], held, injuries = [], underWay }: Scene = {},
) {
  const db = sqliteFixture();
  t.after(() => dom.act(async () => dom.root.render(null)));
  t.after(() => db.connection.close());
  const f = loggingFixture();
  const storage = (await createLocalStorage(db.database)).account(f.connection.origin, 'user-one');
  const response = structuredClone(f.response) as any;
  rows?.(response);
  // A plan's own cuts arrive the same on the deload read; otherwise that read eases every lift.
  const deloaded = structuredClone(response) as any;
  if (!rows) deloaded.exercises.forEach((exercise: any) => (exercise.deloaded = true));
  const connection = {
    ...f.connection,
    get: async (path: string, query?: Record<string, string>) => {
      if (path.startsWith('/api/ai-periodization/')) return plan ?? {};
      if (path === '/api/injuries') {
        return injuries.map((injury, i) => ({ id: `made-up-${i}`, userId: 'user-one', severity: 'moderate',
          notes: null, startedDate: '2026-03-01', createdAt: '2026-03-01T00:00:00Z',
          updatedAt: '2026-03-01T00:00:00Z', ...(injury as object) }));
      }
      if (path !== '/api/workout-data') return [];
      const read = query?.aiDeload === '1' ? 'deload' : 'full';
      if (held === read) await answer;
      if (read === 'full') return response;
      return slowDeload ? new Promise(() => {}) : deloaded;
    },
  };
  let release = (_ok: boolean) => {};
  const answer = new Promise<void>((resolve, reject) => {
    release = (ok) => (ok ? resolve() : reject(new Error('Made-up network failure.')));
  });
  answer.catch(() => {});
  for (const read of saved) {
    const spec = sessionPreparationSpec(sessionId, read === 'deload');
    await storage.set(`workout-resource.v1:${resourceKey(spec)}`, JSON.stringify({
      origin: connection.origin, userId: connection.userId, savedAt: Date.now() - 3_600_000,
      cacheEpoch: 0, holdEpoch: 0, data: read === 'deload' ? deloaded : response,
    }));
  }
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
  const publishMood = (logged: NonNullable<Scene['mood']>) =>
    (world.store as unknown as { publish(p: object): void }).publish({
      moods: { [world.today]: { id: 'm1', userId: 'u1', logDate: world.today, energyLevel: 'good', ...logged } },
    });
  if (mood) publishMood(mood);
  if (choice) {
    await world.store.markOnly(BREAK_CHOICE_PREFIX, breakChoiceKey(world.today, choice));
  }
  (globalThis as any).__screen = {
    workout: {
      signedIn: true, timezone: 'Australia/Brisbane',
      catalog: { program: { ...f.catalog.program, phaseMode: 'ai_dynamic' }, recommendation: null },
    },
    journal: { data: { workouts: underWay
      ? [{ status: 'active', sessionId, sessionName: 'Made-up day', intensityMode: 'full', exercises: [] }]
      : [] } },
  };
  const resources = new WorkoutResources(storage, connection);
  await dom.act(async () =>
    dom.root.render(dom.h(WorkoutResourcesProvider, { resources, key: Math.random() },
      dom.h(SessionScreen, { sessionId, openAccount() {}, openWorkout() {}, closeSession() {} }))));
  await dom.act(async () => dom.wait(200));
  return {
    kept: () => breakChoiceOf(world.store.getSnapshot().markers, world.today),
    html: () => document.getElementById('root')!.innerHTML,
    /** The held read answers (or fails). */
    async answer(ok = true) {
      await dom.act(async () => {
        release(ok);
        await dom.wait(200);
      });
    },
    /** A check-in saved while the screen is open. */
    async logMood(logged: NonNullable<Scene['mood']>) {
      await dom.act(async () => {
        publishMood(logged);
        await dom.wait(100);
      });
    },
    async click(label: string) {
      await dom.click(label);
      await dom.act(async () => dom.wait(200));
    },
  };
}
