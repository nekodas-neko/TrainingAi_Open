import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4777 item 3 (see #4708 for the setup): Home reads a few fields from the Health and Apple import stores. A publish that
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
const { HealthStoreProvider, useHealthSleep, useHealthBody, useHealthData } =
  await import(dataProvider);
const { HealthProvider } = await import(importProvider);
const { emptyHealthState } = await import('../src/features/health/data/HealthStore.ts');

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


const renders = { whole: 0, sleep: 0, body: 0 };
const seen: { sleep?: unknown; body?: unknown } = {};
function WholeReader() {
  useHealthData();
  renders.whole++;
  return null;
}
function SleepReader() {
  seen.sleep = useHealthSleep();
  renders.sleep++;
  return null;
}
function BodyReader() {
  seen.body = useHealthBody();
  renders.body++;
  return null;
}
const settle = () => dom.act(async () => dom.wait(30));
const sleepRow = (date: string) => ({ date }) as never;

test('a Health publish that changes neither sleep nor body re-renders neither reader', async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(
        HealthProvider,
        null,
        dom.h(
          HealthStoreProvider,
          { store: health },
          dom.h(WholeReader),
          dom.h(SleepReader),
          dom.h(BodyReader),
        ),
      ),
    ),
  );
  await settle();
  const before = { ...renders };
  await dom.act(async () => health.publish({ syncing: true, refreshing: true }));
  await dom.act(async () => health.publish({ held: null, heldAt: 3, error: 'x' }));
  await dom.act(async () => health.publish({ checkins: {} }));
  assert.ok(renders.whole > before.whole, 'the whole-store hook does re-render, so the harness sees publishes');
  assert.equal(renders.sleep, before.sleep, 'sleep reader did not re-render');
  assert.equal(renders.body, before.body, 'body reader did not re-render');
});

test('new sleep rows reach the sleep reader and not the body reader', async () => {
  const before = { ...renders };
  await dom.act(async () => health.publish({ sleep: [sleepRow('2026-01-02')] }));
  assert.equal(renders.sleep - before.sleep, 1);
  assert.equal(renders.body, before.body);
  assert.deepEqual((seen.sleep as { date: string }[]).map((n) => n.date), ['2026-01-02']);
});

test('a waiting entry reaches both readers, a denied store empties them', async () => {
  const before = { ...renders };
  await dom.act(async () => health.publish({ operations: [] }));
  assert.equal(renders.sleep - before.sleep, 1, 'a new operations list is a change to overlay');
  await dom.act(async () => health.publish({ denied: true }));
  assert.deepEqual(seen.sleep, []);
  assert.equal(seen.body, null);
});

test('the Home sections no longer take the whole stores', () => {
  const dir = '../src/features/home/components/';
  for (const name of ['HomeTimeline', 'HomeEnergy', 'HomeBanners', 'HomeWidgets', 'HomeScores']) {
    const file = readFileSync(new URL(`${dir}${name}.tsx`, import.meta.url), 'utf8');
    for (const hook of ['useHealthData()', 'useNutrition()', 'useActivities()']) {
      assert.ok(!file.includes(hook), `${name} does not call ${hook}`);
    }
  }
  const timeline = readFileSync(new URL(`${dir}HomeTimeline.tsx`, import.meta.url), 'utf8');
  assert.match(timeline, /const events = useMemo\(/, 'the timeline event list is memoised');
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
