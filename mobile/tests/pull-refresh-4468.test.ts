// #4468: a pull forces the views that depend on a device having synced, not the whole screen.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { z } from 'zod';

const resume = new URL('../src/core/sync/resume.ts', import.meta.url).href;
const stub = new URL('./fixtures/app-state-stub.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === resume && (specifier === 'react-native' || specifier === 'react'))
      return { url: stub, shortCircuit: true };
    return next(specifier, context);
  },
});
const { WorkoutResources, resourceKey } = await import(
  '../src/features/workouts/data/WorkoutResources.ts'
);
const { pullHealth } = await import('../src/features/health/data/pull-refresh.ts');
const { pullHome } = await import('../src/features/home/data/pull-refresh.ts');
const { reloadDayOnResume, dayKinds } = await import('../src/features/nutrition/data/reconnect.ts');
const health = await import('../src/features/health/data/models.ts');
const body = await import('../src/features/health/data/body-models.ts');
const checkin = await import('../src/features/health/data/checkin.ts');
const workouts = await import('../src/features/workouts/data/models.ts');
const { healthViewSpecs } = await import('../src/features/health/data/pull-refresh.ts');
const { setAppState } = await import(stub);
const { setup, date } = await import('./nutrition-fixture-4427.ts');

type Spec = import('../src/features/workouts/data/WorkoutResources.ts').ResourceSpec<unknown>;
const today = '2026-10-11';
const MINUTE = 60_000;
// The same route and query as the real view, with a schema that takes any answer.
const open = (spec: { path: string; query?: Record<string, string>; partition?: string; ttl?: number }): Spec => ({
  path: spec.path,
  ttl: spec.ttl,
  query: spec.query,
  partition: spec.partition,
  schema: z.unknown(),
});

function harness() {
  let clock = Date.parse(today + 'T03:00:00Z');
  const reads = new Map<string, number>();
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    get: async (path: string, query?: Record<string, string>) => {
      const key = path + (query ? '?' + new URLSearchParams(query).toString() : '');
      reads.set(key, (reads.get(key) ?? 0) + 1);
      // The training store checks the programs it is given, so those come back well formed.
      return path === '/api/workout-templates' ? { programs: [] } : { ok: true };
    },
  };
  const disk = new Map<string, string>();
  const storage = {
    get: async (key: string) => disk.get(key) ?? null,
    set: async (key: string, value: string) => void disk.set(key, value),
    remove: async (key: string) => void disk.delete(key),
  };
  const resources = new WorkoutResources(storage, connection as never, () => clock);
  return {
    resources,
    reads,
    advance: (ms: number) => void (clock += ms),
    count: (path: string) => [...reads].filter(([k]) => k.split('?')[0] === path).reduce((n, [, c]) => n + c, 0),
    total: () => [...reads.values()].reduce((a, b) => a + b, 0),
    // Shows each spec: loaded once, then watched as a mounted card would.
    async show(specs: readonly Spec[]) {
      const releases = specs.map((spec) => resources.watch(spec));
      await Promise.all(specs.map((spec) => resources.load(spec)));
      return () => releases.forEach((release) => release());
    },
  };
}

const bodyPanel = () => healthViewSpecs('body', today).map(open);
const trainingPanel = () => healthViewSpecs('training', today).map(open);
const ring = () => [open(body.ouraStatsSpec(today)), open(body.ringBatterySpec)];

test('Health: a pull sends the readiness read for a view loaded 60 seconds ago', async () => {
  const t = harness();
  const release = await t.show([...bodyPanel(), ...ring()]);
  t.reads.clear();
  t.advance(MINUTE);
  await pullHealth(t.resources);
  assert.equal(t.count('/api/readiness-score'), 1);
  assert.equal(t.count('/api/nutrition/energy-balance'), 1);
  assert.equal(t.count('/api/oura/hr-day'), 1);
  assert.equal(t.count('/api/oura/stats'), 1);
  assert.equal(t.count('/api/oura/ring-battery'), 1);
  assert.equal(t.count('/api/health/trends'), 1);
  release();
});

test('Health: long history on the panel keeps its five-minute life', async () => {
  const t = harness();
  const release = await t.show(bodyPanel());
  t.reads.clear();
  t.advance(MINUTE);
  await pullHealth(t.resources);
  for (const path of ['/api/user/goals', '/api/user/profile']) {
    assert.equal(t.count(path), 0, path);
  }
  release();
});

// The first version forced from the first-paint list, so cards outside it stayed stale: the stress
// line beside a forced heart-rate line, the weights cards after a scale sync, the activity list
// after a strap or watch run. A pull goes by what is being watched.
test('Health: a pull forces every device-dependent view a card is watching, listed for first paint or not', async () => {
  const t = harness();
  type View = { path: string; query?: Record<string, string> };
  const cards = ([
    { path: '/api/body-battery/stress-day', query: { date: today } },
    { path: '/api/health/hr-recovery-profile' },
    { path: '/api/training-stress' },
    { path: '/api/training-load' },
    { path: '/api/progress-summary' },
    { path: '/api/weights-summary' },
    { path: '/api/activity-logs', query: { days: '30' } },
  ] as View[]).map(open);
  const history = ([{ path: '/api/strength-trend' }, { path: '/api/user/goals' }] as View[]).map(open);
  const release = await t.show([...cards, ...history]);
  t.reads.clear();
  t.advance(MINUTE);
  await pullHealth(t.resources);
  for (const card of cards) assert.equal(t.count(card.path), 1, card.path);
  for (const card of history) assert.equal(t.count(card.path), 0, card.path);
  release();
});

test("Health: a panel that is not in view is not read at all", async () => {
  const t = harness();
  const hidden = await t.show(bodyPanel());
  const release = await t.show(trainingPanel());
  // A hidden panel's cards stop watching (the panels sit in a retained, inactive view).
  hidden();
  t.reads.clear();
  t.advance(6 * MINUTE);
  await pullHealth(t.resources);
  // Stale or not, nothing the hidden body panel alone reads is requested.
  assert.equal(t.count('/api/oura/hr-day'), 0);
  assert.equal(t.count('/api/zone-minutes'), 0);
  assert.equal(t.count('/api/sleep-performance-correlation'), 0);
  // The panel in view is.
  assert.equal(t.count('/api/health/trends'), 1);
  release();
});

test('Health: a pull never sends more than a forced refresh of the whole screen did', async () => {
  const specs = [...bodyPanel(), ...trainingPanel(), ...ring()];
  const unique = new Set(specs.map((spec) => resourceKey(spec))).size;
  for (const view of ['body', 'training'] as const) {
    const t = harness();
    const release = await t.show(specs);
    t.reads.clear();
    t.advance(MINUTE);
    await pullHealth(t.resources);
    assert.ok(t.total() <= unique, `${view}: ${t.total()} reads for ${unique} views`);
    release();
  }
});

test('Health: a pull after the five minutes is up reads what is old, once', async () => {
  const t = harness();
  const release = await t.show(bodyPanel());
  t.reads.clear();
  t.advance(6 * MINUTE);
  await pullHealth(t.resources);
  assert.equal(t.count('/api/readiness-score'), 1);
  assert.equal(t.count('/api/user/goals'), 1);
  release();
});

const homeViews = () => [
  open(health.readinessSpec(today)),
  open(health.batterySpec(today)),
  open(health.energySpec(today)),
  open(checkin.verdictSpec(today)),
  open(health.profileSpec),
  open(workouts.programSpec),
  open(workouts.calendarSpec(2026, 10)),
  open(workouts.calendarSpec(2026, 9)),
  open(workouts.streakDataSpec),
];

test('Home: a pull sends no calendar or streak read within five minutes, and still reads the profile and programs', async () => {
  const t = harness();
  const release = await t.show(homeViews());
  t.reads.clear();
  t.advance(MINUTE);
  await pullHome(t.resources);
  for (const path of ['/api/calendar-data', '/api/streak-data']) {
    assert.equal(t.count(path), 0, path);
  }
  // Only an edit on this phone expires these two, and they live an hour and six hours: a pull is
  // the one way to see a change made on the web app or another device.
  assert.equal(t.count('/api/user/profile'), 1);
  assert.equal(t.count('/api/workout-templates'), 1);
  assert.equal(t.count('/api/readiness-score'), 1);
  assert.equal(t.count('/api/body-battery'), 1);
  assert.equal(t.count('/api/nutrition/energy-balance'), 1);
  assert.equal(t.count('/api/sleep-verdict'), 1);
  release();
});

test('Home: a pull sends fewer reads than a forced refresh of every watched view', async () => {
  const forcedAll = harness();
  const a = await forcedAll.show(homeViews());
  forcedAll.reads.clear();
  forcedAll.advance(MINUTE);
  await forcedAll.resources.refreshVisible(true);
  const before = forcedAll.total();
  a();
  const t = harness();
  const b = await t.show(homeViews());
  t.reads.clear();
  t.advance(MINUTE);
  await pullHome(t.resources);
  assert.equal(before, homeViews().length);
  assert.ok(t.total() < before, `${t.total()} reads against ${before}`);
  b();
});

test('Home: views with a longer life than five minutes are not hurried by a pull', async () => {
  const t = harness();
  const release = await t.show(homeViews());
  t.reads.clear();
  t.advance(6 * MINUTE);
  await pullHome(t.resources);
  // Calendars live thirty minutes and the streak six hours: a pull does not hurry them.
  assert.equal(t.count('/api/calendar-data'), 0);
  assert.equal(t.count('/api/streak-data'), 0);
  assert.equal(t.count('/api/readiness-score'), 1);
  release();
});

test('Nutrition: back in the app after ten minutes the day is read again; after 30 seconds it is not', async () => {
  let clock = Date.parse(date + 'T03:00:00Z');
  const t = setup(() => clock);
  await t.open();
  for (const kind of dayKinds) await t.store.refresh(kind, date);
  const listener = reloadDayOnResume(t.store, date);
  t.reads.clear();
  clock += 30_000;
  setAppState('background');
  setAppState('active');
  await t.settle();
  assert.equal(t.total(), 0, 'nothing after 30 seconds');
  clock += 10 * 60_000;
  setAppState('background');
  setAppState('active');
  await t.settle();
  assert.equal(t.count('/api/nutrition/food-logs', { date }), 1);
  assert.equal(t.count('/api/nutrition/meal-types'), 1);
  // Straight back again: the day was just read, so it is not read twice.
  const after = t.total();
  setAppState('background');
  setAppState('active');
  await t.settle();
  assert.equal(t.total(), after);
  listener.remove();
  t.store.cancel();
  t.resources.cancel();
});

test('Nutrition: once the tab is hidden its listener is removed and nothing is read', async () => {
  let clock = Date.parse(date + 'T03:00:00Z');
  const t = setup(() => clock);
  await t.open();
  const listener = reloadDayOnResume(t.store, date);
  listener.remove();
  t.reads.clear();
  clock += 10 * 60_000;
  setAppState('background');
  setAppState('active');
  await t.settle();
  assert.equal(t.total(), 0);
  t.store.cancel();
  t.resources.cancel();
});
