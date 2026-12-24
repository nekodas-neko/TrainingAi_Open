// #5090 review: asking for the deload (Home's "Lighter session", or the screen's own link) with no saved
// copy of it is not a failed read while the request is still out. The REAL WorkoutResources and provider;
// the server answers when the test says. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { loggingFixture, programId } from './logging-fixture.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

const stubs = here('./reads-on-return-stubs.ts');
const provider = here('../../src/features/workouts/data/WorkoutDataProvider.tsx');
const hook = here('../../src/features/workouts/data/useSessionPreparation.ts');
const dom = await loadDom([
  {
    from: provider,
    to: stubs,
    specifiers: ['expo-crypto', '../../account/AccountProvider',
      '../../../core/storage/StorageProvider', '../WorkoutProvider'],
  },
]);
const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { WorkoutResourcesProvider } = await import(provider);
const { useSessionPreparation } = await import(hook);

const choice: { now?: 'full' } = {};
const prescribedDeload = {
  state: {
    phase: 'deload', prescriptionStatus: 'auto_applied',
    prescription: { phase: 'deload', phaseAction: 'deload_recommended', deload: true, exercises: [],
      reasoning: 'Made-up.', estimatedSessionDurationMin: 40 },
  },
};
const FAILED = 'Could not load the deload. You are on the full plan.';
type Held = { resolve: (v: unknown) => void; reject: (e: Error) => void };

async function open(t: { after(fn: () => void): void }, lighter: boolean, plan?: unknown) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const f = loggingFixture();
  const storage = (await createLocalStorage(db.database)).account(f.connection.origin, 'user-one');
  const deload: Held[] = [];
  const connection = {
    ...f.connection,
    get: async (path: string, query?: Record<string, string>) => {
      if (query?.aiDeload === '1') {
        return new Promise((resolve, reject) => deload.push({ resolve, reject }));
      }
      if (path.startsWith('/api/ai-periodization/')) return plan ?? {};
      return path === '/api/workout-data' ? f.response : {};
    },
  };
  const resources = new WorkoutResources(storage, connection);
  // Every render's failure line, not only the one left after things settle.
  const said: (string | null)[] = [];
  const seen: { hook: ReturnType<typeof useSessionPreparation> } = {} as never;
  function Probe() {
    seen.hook = useSessionPreparation(
      f.session, programId, !!plan, false,
      { choice: lighter ? 'lighter' : plan ? choice.now : undefined, sick: false, protectedMuscles: [] },
    );
    said.push(seen.hook.deloadFailure);
    return null;
  }
  const settle = () => dom.act(async () => dom.wait(150));
  await dom.act(async () =>
    dom.root.render(
      dom.h(WorkoutResourcesProvider, { resources, key: Math.random() }, dom.h(Probe, {})),
    ),
  );
  t.after(async () => {
    await dom.act(async () => dom.root.render(null));
  });
  await settle();
  const deloaded = structuredClone(f.response) as any;
  deloaded.exercises.forEach((exercise: any) => (exercise.deloaded = true));
  return { seen, deload, settle, deloaded, said };
}

for (const [name, lighter] of [['Lighter session', true], ['Deload today instead', false]] as const) {
  test(`${name}: still loading while the answer is out, then the deload`, async (t) => {
    const f = await open(t, lighter);
    if (!lighter) {
      await dom.act(async () => f.seen.hook.chooseDeload(true));
      await f.settle();
    }
    assert.equal(f.seen.hook.deloadFailure, null);
    assert.equal(f.seen.hook.deloadLoading, true);
    assert.equal(f.seen.hook.options.aiDeload, false);
    await dom.act(async () => f.deload[0].resolve(f.deloaded));
    await f.settle();
    assert.equal(f.seen.hook.deload, true);
    assert.equal(f.seen.hook.options.aiDeload, true);
    assert.equal(f.seen.hook.deloadFailure, null);
  });

  test(`${name}: a read that failed says so, and a later good one clears it`, async (t) => {
    const f = await open(t, lighter);
    if (!lighter) {
      await dom.act(async () => f.seen.hook.chooseDeload(true));
      await f.settle();
    }
    await dom.act(async () => f.deload[0].reject(new TypeError('offline')));
    await f.settle();
    assert.equal(f.seen.hook.deloadFailure, FAILED);
    assert.equal(f.seen.hook.deloadLoading, false);
    assert.equal(f.seen.hook.deload, false);

    await dom.act(async () => f.seen.hook.chooseDeload(true));
    await f.settle();
    assert.equal(f.seen.hook.deloadFailure, null, 'asked again: loading, not failed');
    assert.equal(f.seen.hook.deloadLoading, true);
    await dom.act(async () => f.deload.at(-1)!.resolve(f.deloaded));
    await f.settle();
    assert.equal(f.seen.hook.deload, true);
    assert.equal(f.seen.hook.deloadFailure, null);
  });
}

test('a later read nobody tapped for (the screen Refresh) also clears the failure', async (t) => {
  const f = await open(t, true);
  await dom.act(async () => f.deload[0].reject(new TypeError('offline')));
  await f.settle();
  assert.equal(f.seen.hook.deloadFailure, FAILED);
  await dom.act(async () => f.seen.hook.refresh());
  await f.settle();
  await dom.act(async () => f.deload.at(-1)!.resolve(f.deloaded));
  await f.settle();
  assert.equal(f.seen.hook.deloadFailure, null);
  assert.equal(f.seen.hook.deload, true);
});

test('"Full session" keeps a waiting deload plan off; with no answer the plan still chooses', async (t) => {
  choice.now = 'full';
  const full = await open(t, false, prescribedDeload);
  assert.equal(full.seen.hook.prescribedState?.prescription?.deload, true, 'the plan was read');
  assert.equal(full.seen.hook.deload, false);
  assert.equal(full.seen.hook.deloadLoading, false);
  assert.equal(full.seen.hook.options.aiDeload, false);
  assert.equal(full.seen.hook.options.fullOverride, false, 'never the whole-screen override');
  assert.equal(full.deload.length, 0, 'no deload was asked for');

  choice.now = undefined;
  const asked = await open(t, false, prescribedDeload);
  assert.equal(asked.deload.length, 1);
});

test('the earlier look at the phone\'s own copy never shows as a failed load, not for one frame', async (t) => {
  // The screen looked at the phone's copy when it opened, before the deload was asked for.
  const f = await open(t, false);
  await dom.act(async () => f.seen.hook.chooseDeload(true));
  await f.settle();
  assert.deepEqual(f.said.filter(Boolean), []);
  await dom.act(async () => f.deload[0].resolve(f.deloaded));
  await f.settle();
  assert.deepEqual(f.said.filter(Boolean), []);
});
