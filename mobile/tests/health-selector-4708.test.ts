import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4708 item 7: a reader of one Health field must not re-render for a publish that leaves that
// field alone, and must still re-render when the field changes. The real provider and hooks run
// under react-dom in jsdom; only the contexts they read are stubbed.
const provider = here('../../src/features/health/data/HealthDataProvider.tsx');
const dom = await loadDom([
  {
    from: provider,
    to: here('./health-clock-stubs.ts'),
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
]);
const { HealthStoreProvider, useHealthSelector, useLatestBodyweightKg } = await import(provider);
const { emptyHealthState } = await import('../src/features/health/data/HealthStore.ts');

let state: any = {
  ...emptyHealthState,
  body: { today: null, recent: [], latestWeightKg: 80, latestWeightDate: '2026-01-01', activeEnergyKcalToday: null },
};
const listeners = new Set<() => void>();
const store = {
  subscribe: (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  getSnapshot: () => state,
  initialize: async () => {},
  sync: async () => {},
  refresh: async () => {},
  retryMarked: async () => {},
  cancel: () => {},
};
const publish = (patch: object = {}) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};

const renders = { weight: 0, ready: 0 };
const seen: { weight?: number | null; ready?: boolean } = {};
function Weight() {
  seen.weight = useLatestBodyweightKg();
  renders.weight++;
  return null;
}
function Ready() {
  seen.ready = useHealthSelector((s: { ready: boolean }) => s.ready);
  renders.ready++;
  return null;
}
const settle = () => dom.act(async () => dom.wait(30));

test('a publish that changes neither value re-renders neither reader', async () => {
  await dom.act(async () =>
    dom.root.render(dom.h(HealthStoreProvider, { store }, dom.h(Weight), dom.h(Ready))),
  );
  await settle();
  assert.equal(seen.weight, 80);
  const before = { ...renders };
  await dom.act(async () => publish({ syncing: true }));
  await dom.act(async () => publish({ refreshing: true, bodyAt: 5 }));
  assert.equal(renders.weight, before.weight);
  assert.equal(renders.ready, before.ready);
});

test('a publish that changes a value it reads re-renders that reader', async () => {
  const before = { ...renders };
  await dom.act(async () =>
    publish({ body: { ...state.body, latestWeightKg: 81.5 } }),
  );
  assert.equal(seen.weight, 81.5);
  assert.ok(renders.weight > before.weight, 'weight reader re-rendered');
  assert.equal(renders.ready, before.ready, 'ready reader did not');
  await dom.act(async () => publish({ ready: true }));
  assert.equal(seen.ready, true);
  assert.ok(renders.ready > before.ready, 'ready reader re-rendered');
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
