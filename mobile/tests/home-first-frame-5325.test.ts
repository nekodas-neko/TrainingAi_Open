// #5325: the day review's row is in Home's first frame in the evening, and a dismissed one is never
// drawn. The REAL HomeStoreProvider, HomeStore, storage and HomeBanners; the start-up gate is stood
// in by a read queued in a parent's layout effect, as the catalog's is. Made-up values.
import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import { useLayoutEffect, useState } from 'react';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { HomeStore } from '../src/features/home/data/HomeStore.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

const banners = here('../../src/features/home/components/HomeBanners.tsx');
const provider = here('../../src/features/home/data/HomeProvider.tsx');
const dom = await loadDom([
  {
    from: banners,
    to: here('./updates-row-stubs-5325.ts'),
    specifiers: ['react-native', '../../../shared/ui/Pressable', '../../../shared/ui/undo/UndoProvider',
      '../../../shared/ui/useReducedMotion', '../../../shared/ui/layoutMotion', '../../../shared/ui',
      '../../../shared/theme/ThemeProvider', '../../health/data/HealthDataProvider',
      '../../workouts/data/WorkoutDataProvider', '../../health/data/models',
      '../../activities/data/ActivityProvider', './DetectedWalkSheet', '../data/detected-walks',
      '../../nutrition/components/GoalRecommendation', '../../../core/reporting/index.ts'],
  },
  {
    from: provider,
    to: here('./home-first-frame-stubs-5325.ts'),
    specifiers: ['react-native', 'expo-crypto', '../../account/AccountProvider',
      '../../../core/storage/StorageProvider', '../../workouts/data/WorkoutDataProvider',
      '../../workouts/WorkoutProvider', '../../health/data/HealthDataProvider', './home-changed',
      '../../../core/sync/resume', '../../../core/sync/UploadPacer', '../../../shared/device-timezone.ts'],
  },
]);
const { HomeBanners } = await import(banners);
const { HomeStoreProvider } = await import(provider);

// 18:30 where the stubbed zone is UTC; only the clock is made up.
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-25T18:30:00Z') });
after(() => mock.timers.reset());

const origin = 'https://example.com';
async function coldOpen(t: { after(fn: () => unknown): void }, markers: Record<string, boolean>) {
  const db = sqliteFixture();
  t.after(() => dom.act(async () => dom.root.render(null)));
  t.after(() => db.connection.close());
  // A phone's reads take a moment; without that, every queued read would land before React draws.
  const slow = { ...db.database, getFirstAsync: async (...args: Parameters<typeof db.database.getFirstAsync>) => {
    await dom.wait(100);
    return db.database.getFirstAsync(...args);
  } };
  const storage = (await createLocalStorage(slow as typeof db.database)).account(origin, 'u1');
  if (Object.keys(markers).length) {
    await storage.set('home.v1', JSON.stringify({ version: 1, origin, userId: 'u1', moods: {},
      preferences: {}, operations: [], savedAt: {}, markers }));
  }
  const offline = async () => { throw new TypeError('offline'); };
  const store = new HomeStore(storage,
    { origin, userId: 'u1', timezone: null, get: offline, post: offline, patch: offline } as never,
    () => '10000000-0000-4000-8000-000000000001');
  const frames: string[] = [];
  const text = () => document.getElementById('root')!.textContent ?? '';
  function FirstFrame() {
    useLayoutEffect(() => void frames.push(text()), []);
    return null;
  }
  const banners = () =>
    dom.h('div', null,
      dom.h(HomeBanners, { openWeek() {}, openReview() {}, openMorning() {} }),
      dom.h(FirstFrame, {}));
  // As in the app: the read the gate waits for is queued by a component above Home's provider, and
  // the screen is under both.
  function Catalog() {
    const [open, setOpen] = useState(false);
    useLayoutEffect(() => void storage.get('catalog').then(() => setOpen(true)), []);
    return dom.h(HomeStoreProvider, { store }, open ? banners() : null);
  }
  await dom.act(async () => dom.root.render(dom.h(Catalog, {})));
  // Short steps: React draws what was asked for at the end of each, so the first frame is drawn
  // as soon as the gate's own read lands.
  for (let step = 0; step < 50; step++) await dom.act(async () => dom.wait(10));
  return { first: frames[0]!, now: text() };
}

test('at 18:30, with no row stored for today, the day review is in the first frame', async (t) => {
  const { first } = await coldOpen(t, {});
  assert.match(first, /Day in review/);
});

test('a day review dismissed today is never drawn', async (t) => {
  const { first, now } = await coldOpen(t, { 'day:2026-03-25': true });
  assert.doesNotMatch(first, /Day in review/);
  assert.doesNotMatch(now, /Day in review/);
});
