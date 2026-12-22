import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { todayInTz } from '@trainingai/shared/date-utils';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4952 item 5: the Nutrition day, the Oura handoff and the readiness question took the whole
// Health store, so every publish re-rendered them. The source check pins which hook each uses; the
// probes run those hooks against a stand-in store under react-dom and count renders.
const read = (path: string) => readFileSync(new URL('../src/features/' + path, import.meta.url), 'utf8');
test('the three readers no longer call the whole-store hook', () => {
  for (const [file, hooks] of [
    ['nutrition/screens/NutritionScreen.tsx', ['useHealthClock', 'useHealthSelector']],
    ['health/OuraHandoffProvider.tsx', ['useHealthClock']],
    ['home/data/useReadinessQuestion.ts', ['useHealthClock', 'useHealthSelector']],
  ] as const) {
    const source = read(file);
    assert.doesNotMatch(source, /useHealthData\b/, `${file} reads the whole store`);
    for (const hook of hooks) assert.match(source, new RegExp(hook), `${file} uses ${hook}`);
  }
});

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
const { HealthStoreProvider, useHealthSelector, useHealthClock, useHealthData } = await import(provider);
const { emptyHealthState, overlayBody } = await import('../src/features/health/data/HealthStore.ts');

const today = todayInTz('Australia/Brisbane');
let state: any = {
  ...emptyHealthState,
  body: { today: { date: today, waterMl: 500 }, recent: [], latestWeightKg: 80, latestWeightDate: '2026-01-01', activeEnergyKcalToday: null },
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

const renders = { whole: 0, nutrition: 0, handoff: 0, readiness: 0 };
const seen: { water?: number | null } = {};
// On main: the whole-store hook.
function Whole() {
  useHealthData();
  renders.whole++;
  return null;
}
// NutritionScreen's reads.
function Nutrition() {
  useHealthClock();
  seen.water = useHealthSelector((s: any, clock: { today: string }) =>
    s.denied ? null : (overlayBody(s.body, s.operations, clock.today)?.today?.waterMl ?? null),
  );
  renders.nutrition++;
  return null;
}
// OuraHandoffProvider's reads.
function Handoff() {
  useHealthClock();
  renders.handoff++;
  return null;
}
// useReadinessQuestion's reads.
function Readiness() {
  useHealthClock();
  useHealthSelector((s: any) => s.operations);
  useHealthSelector((s: any) => s.checkins);
  useHealthSelector((s: any) => s.readinessResponses);
  renders.readiness++;
  return null;
}
const settle = () => dom.act(async () => dom.wait(30));

test('a sync flag, a refresh flag and a new night leave the three readers alone', async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(HealthStoreProvider, { store }, dom.h(Whole), dom.h(Nutrition), dom.h(Handoff), dom.h(Readiness)),
    ),
  );
  await settle();
  assert.equal(seen.water, 500);
  const before = { ...renders };
  await dom.act(async () => publish({ syncing: true }));
  await dom.act(async () => publish({ refreshing: true, bodyAt: 5 }));
  await dom.act(async () => publish({ syncing: false, sleep: [] }));
  console.log(`renders over three publishes: whole store ${renders.whole - before.whole}, nutrition ${renders.nutrition - before.nutrition}, handoff ${renders.handoff - before.handoff}, readiness ${renders.readiness - before.readiness}`);
  assert.ok(renders.whole - before.whole >= 3, 'the whole-store reader renders for each');
  assert.equal(renders.nutrition, before.nutrition);
  assert.equal(renders.handoff, before.handoff);
  assert.equal(renders.readiness, before.readiness);
});

test('the readers still follow what they read', async () => {
  const before = { ...renders };
  await dom.act(async () => publish({ body: { ...state.body, today: { date: today, waterMl: 750 } } }));
  assert.equal(seen.water, 750, "today's water follows the body");
  assert.equal(renders.nutrition - before.nutrition, 1);
  assert.equal(renders.handoff, before.handoff);
  assert.equal(renders.readiness, before.readiness);
  await dom.act(async () => publish({ checkins: { [today]: { vsNormal: 1 } } }));
  assert.equal(renders.readiness - before.readiness, 1, 'a new check-in reaches the readiness question');
  await dom.act(async () => publish({ operations: [] }));
  assert.equal(renders.readiness - before.readiness, 2, 'queued writes reach the readiness question');
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
