import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4790 item 2.1: a sync or refresh publish must not render the Health tab's body cards. The
// readers take the memoised hooks, the cards are memoised, and the heart-rate day card keeps its
// bucket and trace work between renders. The screens need the native layer to mount, so the
// source checks read what decides each one (as tab-memo-4708 does) and the runtime test mounts the
// real provider with the same hook set the readers now call.
const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const dir = 'features/health/components/';

test('the Health tab readers no longer take the whole store', () => {
  for (const name of [
    'BodyPanel',
    'HrDayCard',
    'SleepTrendsCard',
    'RememberedBedtimeCard',
    'BodySleepCard',
    'HealthViewReady',
  ]) {
    assert.ok(!read(`${dir}${name}.tsx`).includes('useHealthData()'), `${name} does not call useHealthData()`);
  }
  const progress = read(`${dir}ProgressPanel.tsx`);
  assert.ok(!progress.includes('useHealthData()'), 'the goals card does not take the whole store');
  assert.match(progress, /export const ProgressPanel = memo\(/);
});

test('the body cards are memoised and BodyPanel hands them stable props', () => {
  assert.match(read(`${dir}BodyPanel.tsx`), /export const BodyPanel = memo\(/);
  for (const [file, names] of [
    ['BodyWeightCards', ['BodyWeightCard', 'WeightTrendCard', 'BodyFatCard']],
    ['BodyCompositionCards', ['LeanMassCard', 'ScaleCompositionCard']],
    ['BodyHeartCards', ['HeartTiles']],
    ['BodyActivityCards', ['WaterCard']],
  ] as const) {
    const src = read(`${dir}${file}.tsx`);
    for (const name of names) assert.match(src, new RegExp(`export const ${name} = memo\\(`), name);
  }
  const panel = read(`${dir}BodyPanel.tsx`);
  const cards = panel.slice(panel.indexOf('<BodyWeightCard'), panel.indexOf('<HealthMetricCard compact title="BMI"'));
  assert.doesNotMatch(cards, /=\{\s*\(\)\s*=>/, 'no inline arrow on a memoised card');
  assert.doesNotMatch(panel, /\?\? \[\]/, 'the empty rows are one shared array, not a new one');
  const water = panel.slice(panel.indexOf('<WaterCard'), panel.indexOf('/>', panel.indexOf('<WaterCard')));
  assert.doesNotMatch(water, /=\{\s*\(\)\s*=>/, 'WaterCard takes no inline arrow');
});

test('the heart-rate day card keeps its trace work between renders', () => {
  const src = read(`${dir}HrDayCard.tsx`);
  assert.match(src, /export const HrDayCard = memo\(/);
  assert.match(src, /useMemo\(\(\) => \{\s*const buckets = hrDayBuckets\(/);
  assert.match(src, /const series = useMemo\(/);
  assert.match(src, /const domain = useMemo\(/);
  assert.doesNotMatch(src, /xDomain=\{\[/, 'the chart takes a constant x domain');
});

test('LineChart is memoised and keeps its data-derived geometry', () => {
  const src = read('shared/ui/LineChart.tsx');
  assert.match(src, /export const LineChart = memo\(LineChartImpl\)/);
  assert.match(src, /const valid = useMemo\(/);
  assert.match(src, /const xs = useMemo\(/);
});

// The runtime half: the hook set the readers call, under the real provider.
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
const { HealthStoreProvider, useHealthBody, useHealthClock, useHealthData, useHealthSelector, useHealthSleep } =
  await import(dataProvider);
const { HealthProvider } = await import(importProvider);
const { emptyHealthState } = await import('../src/features/health/data/HealthStore.ts');

let state: any = { ...emptyHealthState, ready: true };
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
const renders = { whole: 0, panel: 0 };
function Whole() {
  useHealthData();
  renders.whole++;
  return null;
}
// What BodyPanel, HrDayCard and the sleep cards now read between them.
function Panel() {
  useHealthBody();
  useHealthSleep();
  useHealthClock();
  useHealthSelector((s: { sleepError: string | null }) => s.sleepError);
  renders.panel++;
  return null;
}
test('a sync or refresh publish renders the whole-store reader and not the panel readers', async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(
        HealthProvider,
        null,
        dom.h(HealthStoreProvider, { store }, dom.h(Whole), dom.h(Panel)),
      ),
    ),
  );
  await dom.act(async () => dom.wait(30));
  const before = { ...renders };
  await dom.act(async () => publish({ syncing: true }));
  await dom.act(async () => publish({ syncing: false, refreshing: true, bodyAt: 4 }));
  await dom.act(async () => publish({ refreshing: false, sleepAt: 5, stale: true }));
  assert.equal(renders.whole - before.whole, 3, 'the whole-store reader renders on each publish');
  assert.equal(renders.panel, before.panel, 'the panel readers render on none');
});

test('a changed sleep error still reaches the panel readers', async () => {
  const before = renders.panel;
  await dom.act(async () => publish({ sleepError: 'offline' }));
  assert.equal(renders.panel - before, 1);
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
