import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4777 item 6: `useHome()` used to refetch the preferences and the mood in an effect of its own,
// so each caller asked once more on mount (about 20 callers). The provider asks once per store
// and day instead. Real provider and hook under react-dom in jsdom; the store is a call counter.
const provider = here('../../src/features/home/data/HomeProvider.tsx');
const dom = await loadDom([
  {
    from: provider,
    to: here('./home-sections-stubs.ts'),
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

const calls: string[] = [];
const store = {
  subscribe: () => () => {},
  getSnapshot: () => emptyHome,
  initialize: async () => {},
  sync: async () => {},
  refresh: async (kind: string) => void calls.push(kind),
  cancel: () => {},
  connection: { timezone: 'Australia/Brisbane' },
};
function Caller() {
  useHome();
  return null;
}

test('twenty useHome() callers cause one preferences refresh and one mood refresh', async () => {
  await dom.act(async () =>
    dom.root.render(
      dom.h(HomeStoreProvider, { store }, ...Array.from({ length: 20 }, () => dom.h(Caller))),
    ),
  );
  await dom.act(async () => dom.wait(20));
  assert.deepEqual(calls.sort(), ['mood', 'preferences']);
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
