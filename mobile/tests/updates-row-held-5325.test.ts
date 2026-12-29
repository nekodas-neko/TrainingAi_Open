// #5325: Home holds the updates row's place from its first draw when the last visit had the row, and
// leaves no gap otherwise. The REAL HomeBanners over stand-ins. Made-up values.
import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

const banners = here('../../src/features/home/components/HomeBanners.tsx');
const stubs = here('./updates-row-stubs-5325.ts');
const dom = await loadDom([
  {
    from: banners,
    to: stubs,
    specifiers: ['react-native', '../../../shared/ui/Pressable', '../../../shared/ui/undo/UndoProvider',
      '../../../shared/ui/useReducedMotion', '../../../shared/ui/layoutMotion', '../../../shared/ui',
      '../../../shared/theme/ThemeProvider', '../data/HomeProvider', '../../health/data/HealthDataProvider',
      '../../workouts/data/WorkoutDataProvider', '../../health/data/models',
      '../../activities/data/ActivityProvider', './DetectedWalkSheet', '../data/detected-walks',
      '../../nutrition/components/GoalRecommendation', '../../../core/reporting/index.ts',
      '../../../core/storage/StorageProvider'],
  },
]);
const { HomeBanners } = await import(banners);
const { world } = await import(stubs);
const memory = await import('../src/features/home/data/updates-row-memory.ts');

// Morning, so no day review; only the clock is made up.
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-25T08:00:00Z') });
after(() => mock.timers.reset());

const KEY = 'home-updates-row.v1';
const goalsDue = { user: { activityLevel: 'moderate', fitnessGoal: 'strength', lastGoalReviewAt: null } };
const answered = (profile: unknown) => ({
  profile: { data: profile, loading: false, error: null },
  readiness: { data: {}, loading: false, error: null },
  digest: { data: null, loading: false, error: null },
  walks: { data: null, loading: false, error: null },
});
const held = () =>
  [...document.querySelectorAll('[data-held]')].map((node) => Number(node.getAttribute('data-held')));
const row = () => document.getElementById('root')!.textContent!.includes('Goals check-in');

let visit = 0;
async function open(remembered: object | null) {
  visit += 1;
  world.disk = new Map(remembered ? [[KEY, JSON.stringify(remembered)]] : []);
  world.reads = {};
  world.home = { ready: false, error: null, store: null, markers: {}, offeredWalks: [], answeredWalks: [] };
  await memory.loadUpdatesRow({
    get: async (k: string) => world.disk.get(k) ?? null,
    set: async (k: string, v: string) => void world.disk.set(k, v),
    remove: async (k: string) => void world.disk.delete(k),
  } as never);
  const draw = () =>
    dom.act(async () =>
      dom.root.render(dom.h(HomeBanners, { key: visit, openWeek() {}, openReview() {}, openMorning: () => visit })));
  await draw();
  return {
    async arrive(profile: unknown) {
      world.reads = answered(profile);
      world.home = { ...world.home, ready: true };
      // A new callback, so the memoised banners draw again.
      await dom.act(async () =>
        dom.root.render(dom.h(HomeBanners, { key: visit, openWeek() {}, openReview() {}, openMorning: () => {} })));
    },
  };
}
const goals = { height: 61, types: ['goals'], day: '2026-03-24', week: '2026-03-23' };

test('the first draw holds the row’s place, and the row then takes it', async () => {
  const screen = await open(goals);
  assert.deepEqual(held(), [61]);
  await screen.arrive(goalsDue);
  assert.deepEqual(held(), []);
  assert.equal(row(), true);
});

test('when this visit has no updates, no gap stays and the next visit holds nothing', async () => {
  const screen = await open(goals);
  await screen.arrive({ user: null });
  assert.deepEqual(held(), []);
  assert.equal(row(), false);
  assert.equal(world.disk.has(KEY), false);
});

test('nothing is held when the last visit had no row, or only one that has passed', async () => {
  await open(null);
  assert.deepEqual(held(), []);
  await open({ height: 61, types: ['day', 'walk'], day: '2026-03-24', week: '2026-03-23' });
  assert.deepEqual(held(), []);
});

test('the row’s height is kept, and dismissing the last update closes its place', async () => {
  const screen = await open(null);
  await screen.arrive(goalsDue);
  await dom.act(async () => world.layout!({ nativeEvent: { layout: { height: 72 } } }));
  assert.equal(JSON.parse(world.disk.get(KEY)!).height, 72);
  await screen.arrive({ user: null });
  assert.deepEqual(held(), []);
  assert.equal(world.disk.has(KEY), false);
});

test('another account’s row is never held, and signing out forgets it', async () => {
  const account = (rows: object | null) => ({ get: async () => rows && JSON.stringify(rows) }) as never;
  await memory.loadUpdatesRow(account(goals));
  assert.equal(memory.heldRowHeight('2026-03-25', '2026-03-23'), 61);
  await memory.loadUpdatesRow(account(null));
  assert.equal(memory.heldRowHeight('2026-03-25', '2026-03-23'), 0);
  await memory.loadUpdatesRow(account(goals));
  memory.forgetUpdatesRow();
  assert.equal(memory.heldRowHeight('2026-03-25', '2026-03-23'), 0);
});
