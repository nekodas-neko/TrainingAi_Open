import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4365: `useHome(select)` runs the selector on every read, so a selector that changes with a prop
// returns the new value although the store published nothing; a static one adds no render.
const provider = here('../../src/features/home/data/HomeProvider.tsx');
const stubs = here('./home-sections-stubs.ts');
const dom = await loadDom([
  {
    from: provider,
    to: stubs,
    specifiers: [
      '../../account/AccountProvider',
      '../../../core/storage/StorageProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../../workouts/WorkoutProvider',
      '../../health/data/HealthDataProvider',
      'expo-crypto',
      '../../../core/sync/resume',
      '../../../shared/device-timezone.ts',
    ],
  },
]);
const { HomeStoreProvider, useHome } = await import(provider);
const { emptyHome } = await import('../src/features/home/data/HomeStore.ts');

let state: any = { ...emptyHome, preferences: { cardColors: { a: '#aaa', b: '#bbb' } } };
const listeners = new Set<() => void>();
const store = {
  subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
  getSnapshot: () => state,
  initialize: async () => {},
  sync: async () => {},
  refresh: async () => {},
  cancel: () => {},
  connection: { timezone: 'Australia/Brisbane' },
};
const publish = (next: object) =>
  dom.act(async () => {
    state = { ...state, ...next };
    for (const l of listeners) l();
  });

let shown: unknown;
let renders = 0;
function ByKey({ which }: { which: 'a' | 'b' }) {
  shown = useHome((home: any) => home.preferences.cardColors?.[which]);
  renders++;
  return null;
}
const mount = (which: 'a' | 'b') =>
  dom.act(async () =>
    dom.root.render(dom.h(HomeStoreProvider, { store }, dom.h(ByKey, { which }))),
  );

test('a selector that changes with a prop returns the new value without a publish', async () => {
  await mount('a');
  assert.equal(shown, '#aaa');
  await mount('b');
  assert.equal(shown, '#bbb');
  await mount('a');
  assert.equal(shown, '#aaa');
});

test('a publish that leaves the selected value alone adds no render', async () => {
  await mount('a');
  await dom.act(async () => dom.wait(30));
  const before = renders;
  await publish({ loading: ['mood'] });
  await publish({ syncing: true });
  assert.equal(renders, before);
  await publish({ preferences: { cardColors: { a: '#123', b: '#bbb' } } });
  assert.equal(shown, '#123');
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
