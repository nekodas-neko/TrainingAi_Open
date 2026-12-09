import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4365: a Home store publish that changes nothing a section shows does not re-render it, and one
// that changes what it shows still does. The real provider, `useHome` and the two sections run.
const provider = here('../../src/features/home/data/HomeProvider.tsx');
const summary = here('../../src/features/home/components/HomeTrainingSummary.tsx');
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
  {
    from: summary,
    to: stubs,
    specifiers: [
      '../../../shared/ui/Pressable',
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../../workouts/WorkoutProvider',
    ],
  },
]);
const { HomeStoreProvider, useHome } = await import(provider);
const { HomeTrainingSummary, HomeWeekStrip } = await import(summary);
const { emptyHome } = await import('../src/features/home/data/HomeStore.ts');
const { counts } = await import(stubs);

let state = emptyHome;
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

const days = {};
const openStats = () => {};
const openDay = () => {};
const parent = { renders: 0 };
// Like HomeScreen: reads all of Home's state, so it re-renders on every publish.
function Parent() {
  useHome();
  parent.renders++;
  return dom.h(
    'div',
    null,
    dom.h(HomeTrainingSummary, {
      days, today: '2026-03-10', loaded: true, streakLoaded: true, schedule: null,
      target: 3, ai: false, openStats,
    }),
    dom.h(HomeWeekStrip, { days, today: '2026-03-10', loaded: true, hasProgram: true, openDay }),
  );
}

test('a loading publish reaches the parent and neither section; a preferences change reaches what shows it', async () => {
  await dom.act(async () =>
    dom.root.render(dom.h(HomeStoreProvider, { store }, dom.h(Parent))),
  );
  await dom.act(async () => dom.wait(30));
  const before = { ...counts, parent: parent.renders };
  await publish({ loading: ['mood'] });
  await publish({ syncing: true });
  assert.ok(parent.renders > before.parent, 'the parent still follows every publish');
  assert.equal(counts.summary, before.summary, 'the training summary skipped');
  assert.equal(counts.strip, before.strip, 'the week strip skipped');
  await publish({ preferences: { cardColors: { streakLeft: '#123456' } } });
  assert.ok(counts.summary > before.summary, 'the summary shows card colours, so it renders');
  assert.equal(counts.strip, before.strip, 'the strip shows none, so it does not');
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
