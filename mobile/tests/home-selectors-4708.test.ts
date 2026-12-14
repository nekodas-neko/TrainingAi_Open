import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4708 item 3: Home reads a few fields from the Health and Apple import stores. A publish that
// changes none of them must not re-render a component that reads exactly those, and a publish that
// changes one must. The real providers and hooks run under react-dom in jsdom; only their native
// leaves are stubbed. The probe calls the same selector hooks HomeScreen calls.
const clockStubs = here('./health-clock-stubs.ts');
const importStubs = here('./health-provider-stubs.ts');
const dataProvider = here('../../src/features/health/data/HealthDataProvider.tsx');
const importProvider = here('../../src/features/health/HealthProvider.tsx');
const dom = await loadDom([
  {
    from: dataProvider,
    to: clockStubs,
    specifiers: [
      '../../account/AccountProvider',
      '../../workouts/WorkoutProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../../../core/storage/StorageProvider',
      '../HealthProvider',
      'expo-crypto',
      '../../../core/sync/resume',
    ],
  },
  {
    from: importProvider,
    to: importStubs,
    specifiers: [
      '../../core/storage/StorageProvider',
      '../account/AccountProvider',
      '../workouts/WorkoutProvider',
      './useDeviceHealthImport',
      './data/AppleHealthImportStore',
    ],
  },
  {
    from: here('../../src/features/health/useHealthReadings.ts'),
    to: importStubs,
    specifiers: ['../../integrations/device-health/readHealth'],
  },
  {
    from: here('../../src/features/health/useAppleSleepReadings.ts'),
    to: importStubs,
    specifiers: [
      '../../integrations/device-health/readSleep',
      '../../integrations/device-health/platform',
      '../../core/reporting/index.ts',
    ],
  },
]);
const { HealthStoreProvider, useHealthSelector } = await import(dataProvider);
const { HealthProvider, useAppleImportSelector } = await import(importProvider);
const { emptyHealthState } = await import('../src/features/health/data/HealthStore.ts');
const { control } = await import('./fixtures/health-provider-stubs.ts');

function fakeStore<S extends object>(initial: S) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSnapshot: () => state,
    publish(patch: Partial<S> = {}) {
      state = { ...state, ...patch };
      for (const l of listeners) l();
    },
    initialize: async () => {},
    sync: async () => {},
    refresh: async () => {},
    retryMarked: async () => {},
    run: async () => {},
    owed: () => false,
    cancel: () => {},
  };
}
const health = fakeStore({ ...emptyHealthState });
const imported = fakeStore({ error: null as string | null, pending: 0 });
control.importStore = imported;

const renders = { health: 0, imported: 0 };
const seen: Record<string, unknown> = {};
function HealthReader() {
  seen.ops = useHealthSelector((s: { operations: unknown[] }) => s.operations.length);
  seen.bodyError = useHealthSelector((s: { bodyError: string | null }) => s.bodyError);
  seen.denied = useHealthSelector((s: { denied: boolean }) => s.denied);
  renders.health++;
  return null;
}
function ImportReader() {
  seen.pending = useAppleImportSelector((s: { pending: number }) => s.pending);
  seen.importError = useAppleImportSelector((s: { error: string | null }) => s.error);
  renders.imported++;
  return null;
}
const settle = () => dom.act(async () => dom.wait(30));

test('a publish that changes none of the fields read re-renders neither reader', async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(
        HealthProvider,
        null,
        dom.h(HealthStoreProvider, { store: health }, dom.h(HealthReader), dom.h(ImportReader)),
      ),
    ),
  );
  await settle();
  const before = { ...renders };
  await dom.act(async () => health.publish({ syncing: true, refreshing: true, bodyAt: 9 }));
  await dom.act(async () => health.publish({ held: null, heldAt: 3 }));
  await dom.act(async () => imported.publish({ busy: true, completed: null } as never));
  await dom.act(async () => imported.publish({ skipped: 4 } as never));
  assert.equal(renders.health, before.health, 'health reader did not re-render');
  assert.equal(renders.imported, before.imported, 'import reader did not re-render');
});

test('a publish that changes a field it reads reaches the reader', async () => {
  const before = { ...renders };
  await dom.act(async () => health.publish({ bodyError: 'Body failed' }));
  assert.equal(seen.bodyError, 'Body failed');
  assert.ok(renders.health > before.health, 'health reader re-rendered');
  assert.equal(renders.imported, before.imported);
  await dom.act(async () => imported.publish({ pending: 2 }));
  assert.equal(seen.pending, 2);
  await dom.act(async () => imported.publish({ error: 'Import failed' }));
  assert.equal(seen.importError, 'Import failed');
  assert.ok(renders.imported > before.imported, 'import reader re-rendered');
});

test('Home no longer takes whole stores or builds the section callbacks inline', () => {
  const src = readFileSync(new URL('../src/features/home/screens/HomeScreen.tsx', import.meta.url), 'utf8');
  for (const hook of ['useHealthData()', 'useAppleImport()', 'useActivities()', 'useNutrition()']) {
    assert.ok(!src.includes(hook), `HomeScreen does not call ${hook}`);
  }
  for (const name of ['HomeHeader', 'UnusualDayCard', 'HomeEnergy', 'HomeBanners', 'WeeklyCheckin', 'HomeTimeline']) {
    const file = readFileSync(new URL(`../src/features/home/components/${name}.tsx`, import.meta.url), 'utf8');
    assert.match(file, new RegExp(`export const ${name} = memo\\(`), `${name} is memoised`);
  }
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
