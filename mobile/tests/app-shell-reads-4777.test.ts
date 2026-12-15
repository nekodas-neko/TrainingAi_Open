import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { loadDom } from './fixtures/dom-harness.ts';

// #4777 item 5: the app shell reads only `refreshIfStale` from the workout context, and no longer
// subscribes to the Health readings for an error only the Settings screen shows.
const dom = await loadDom([]);
const { WorkoutCatalogProvider, useWorkoutContext, useWorkoutRefreshIfStale } = await import(
  '../src/features/workouts/WorkoutProvider.tsx'
);

const listeners = new Set<() => void>();
let state = { cacheReady: false, status: 'loading', catalog: null, refreshing: false, refreshingManually: false, source: null, notice: null };
let refreshes = 0;
const controller = {
  subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
  getSnapshot: () => state,
  initialize: async () => {},
  cancel: () => {},
  refresh: async () => {},
  refreshIfStale: async () => void refreshes++,
  invalidate: async () => {},
};
const publish = (patch: object) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};
const renders = { whole: 0, refresh: 0 };
let refreshIfStale: () => void = () => {};
function Whole() {
  useWorkoutContext();
  renders.whole++;
  return null;
}
function Narrow() {
  refreshIfStale = useWorkoutRefreshIfStale();
  renders.refresh++;
  return null;
}

test('a catalog publish re-renders a whole-context reader and not the refresh-only one', async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(WorkoutCatalogProvider, { controller: controller as never, timezone: 'Australia/Brisbane' }, dom.h(Whole), dom.h(Narrow)),
    ),
  );
  const before = { ...renders };
  await dom.act(async () => publish({ refreshing: true }));
  await dom.act(async () => publish({ refreshing: false, status: 'ready' }));
  assert.ok(renders.whole > before.whole, 'the whole-context reader follows the publishes');
  assert.equal(renders.refresh, before.refresh, 'the refresh-only reader does not');
  refreshIfStale();
  assert.equal(refreshes, 1, 'the callback still reaches the store');
});

test('the shell no longer takes the Health readings or the whole workout context', () => {
  const src = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8');
  const shell = src.slice(src.indexOf('function AppShell()'));
  assert.doesNotMatch(shell, /useHealthContext\(\)/);
  assert.doesNotMatch(shell, /useWorkoutContext\(\)/);
  assert.match(shell, /useWorkoutRefreshIfStale\(\)/);
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
