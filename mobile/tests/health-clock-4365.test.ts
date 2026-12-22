import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4365: a component that reads only the date or the timezone must not re-render when the Health
// store publishes, and its date must still roll over. The real provider and both hooks run under
// react-dom in jsdom; only the contexts they read are stubbed.
const provider = here('../../src/features/health/data/HealthDataProvider.tsx');
const stubs = here('./health-clock-stubs.ts');
const dom = await loadDom([
  {
    from: provider,
    to: stubs,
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
const { HealthStoreProvider, useHealthData, useHealthClock } = await import(provider);
const { emptyHealthState } = await import('../src/features/health/data/HealthStore.ts');

let state = emptyHealthState;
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
const publish = () => {
  state = { ...state };
  for (const l of listeners) l();
};

const renders = { clock: 0, data: 0 };
const seen: { clock?: { today: string; timezone: string }; data?: { today: string } } = {};
function Clock() {
  seen.clock = useHealthClock();
  renders.clock++;
  return null;
}
function Data() {
  seen.data = useHealthData();
  renders.data++;
  return null;
}
async function settle() {
  await dom.act(async () => dom.wait(30));
}

test('a store publish re-renders the store reader and not the date-only reader', async () => {
  await dom.act(async () =>
    dom.root.render(dom.h(HealthStoreProvider, { store }, dom.h(Clock), dom.h(Data))),
  );
  await settle();
  const before = { ...renders };
  await dom.act(async () => publish());
  await dom.act(async () => publish());
  assert.ok(renders.data > before.data, 'useHealthData still re-renders on a publish');
  assert.equal(renders.clock, before.clock, 'useHealthClock does not');
  assert.equal(seen.clock?.timezone, 'Australia/Brisbane');
  assert.equal(seen.clock?.today, seen.data?.today);
});

test('the date-only reader still sees the day roll over at midnight', async () => {
  // Unmount before the clock is faked, so the first tree's real intervals are cleared by the real
  // clearInterval and the run can exit.
  await dom.act(async () => dom.root.render(null));
  mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-03-10T13:59:30Z') });
  try {
    await dom.act(async () =>
      dom.root.render(dom.h(HealthStoreProvider, { store }, dom.h(Clock))),
    );
    assert.equal(seen.clock?.today, '2026-03-10');
    await dom.act(async () => mock.timers.tick(60_000));
    assert.equal(seen.clock?.today, '2026-03-11', 'rolled over to the next local day');
  } finally {
    await dom.act(async () => dom.root.render(null));
    mock.timers.reset();
  }
});

test('no caller that reads only the date or the timezone subscribes to the store', () => {
  const root = new URL('../src', import.meta.url).pathname;
  const dateOnly = /const \{ (today|timezone|today, timezone|timezone, today) \} = useHealthData\(\)/;
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.name === '__check_fixture__' || entry.name === 'node_modules') continue;
      if (entry.isDirectory()) walk(path);
      else if (/\.tsx?$/.test(entry.name) && dateOnly.test(readFileSync(path, 'utf8')))
        offenders.push(path.slice(root.length));
    }
  };
  walk(root);
  assert.deepEqual(offenders, [], 'use useHealthClock where only today or timezone is read');
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
