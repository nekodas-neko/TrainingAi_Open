// #4517. /api/body-metadata marks an answer that lost a read (`degraded`). The phone's saved views keep a
// good copy of the same day for up to half an hour (HELD_COPY_MS), read again through the backoff, and
// never trust a saved copy that carries the mark. HealthStore, which fetches the same route directly,
// follows the same rule over the body figures it holds. Made-up numbers throughout.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import {
  HELD_COPY_MS,
  WorkoutResources,
} from '../src/features/workouts/data/WorkoutResources.ts';
import {
  bodyOverviewSpec,
  bodySpec,
  bodyTrendSpec,
} from '../src/features/health/data/models.ts';
import { HealthStore, overlayBody } from '../src/features/health/data/HealthStore.ts';
import { sqliteFixture } from './storage-fixture.ts';

const D0 = '2026-12-09';
const D1 = '2026-12-10';
const noon = Date.parse('2026-12-10T02:00:00Z'); // noon in Brisbane
const row = (date: string, steps: number, weightKg = 80) => ({ date, steps, weightKg });
const answer = (day: string, steps: number, degraded?: string[]) => ({
  today: row(day, steps),
  recent: [row(day, steps)],
  latestWeightKg: 80,
  latestWeightDate: day,
  activeEnergyKcalToday: steps / 10,
  weekToDate: { steps, calories: steps, waterMl: 0 },
  ...(degraded ? { degraded } : {}),
});
const stepsOf = (data: unknown) => (data as { today: { steps: number } } | null)?.today.steps;

const SPECS: [string, (day: string) => ReturnType<typeof bodySpec>][] = [
  ['body', (d) => bodySpec(d)],
  ['body overview', (d) => bodyOverviewSpec(d) as never],
  ['body trend', (d) => bodyTrendSpec(d, 30) as never],
];

async function resourcesFor(t: { after: (f: () => void) => void }, replies: () => unknown) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let reads = 0;
  let clock = noon;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => {
      reads++;
      return replies();
    },
    post: async () => ({}),
  };
  return {
    scope,
    connection,
    reads: () => reads,
    advance: (ms: number) => (clock += ms),
    open: () => new WorkoutResources(scope, connection, () => clock),
  };
}

for (const [name, make] of SPECS) {
  test(`${name}: a marked answer never shows lower figures than the good copy held for the day`, async (t) => {
    let next: unknown = answer(D1, 6000);
    const f = await resourcesFor(t, () => next);
    const resources = f.open();
    const spec = make(D1);
    await resources.load(spec as never);
    assert.equal(stepsOf(resources.state(spec as never).data), 6000);
    f.advance(6 * 60_000);
    next = answer(D1, 2500, ['activity']);
    await resources.load(spec as never);
    assert.equal(stepsOf(resources.state(spec as never).data), 6000);
    assert.equal(resources.state(spec as never).error, null);
    // And after a restart the saved copy is still the good one.
    const restarted = f.open();
    await restarted.load(spec as never, false, true);
    assert.equal(stepsOf(restarted.state(spec as never).data), 6000);
  });

  test(`${name}: after half an hour the newer marked answer shows, and a good one starts a new hold`, async (t) => {
    let next: unknown = answer(D1, 6000);
    const f = await resourcesFor(t, () => next);
    const resources = f.open();
    const spec = make(D1);
    await resources.load(spec as never);
    f.advance(HELD_COPY_MS + 60_000);
    next = answer(D1, 2500, ['activity']);
    await resources.load(spec as never);
    assert.equal(stepsOf(resources.state(spec as never).data), 2500);
    assert.deepEqual((resources.state(spec as never).data as { degraded?: string[] }).degraded, ['activity']);
    f.advance(31_000);
    next = answer(D1, 7000);
    await resources.load(spec as never);
    assert.equal(stepsOf(resources.state(spec as never).data), 7000);
    f.advance(6 * 60_000);
    next = answer(D1, 100, ['food']);
    await resources.load(spec as never);
    assert.equal(stepsOf(resources.state(spec as never).data), 7000);
  });

  test(`${name}: a saved marked copy is read again on reopening, a good one is trusted`, async (t) => {
    let next: unknown = answer(D1, 2500, ['food']);
    const f = await resourcesFor(t, () => next);
    const spec = make(D1);
    await f.open().load(spec as never);
    assert.equal(f.reads(), 1);
    // Closed and opened a minute later, well inside the five minutes a saved copy is trusted for.
    f.advance(60_000);
    await f.open().load(spec as never);
    assert.equal(f.reads(), 2, 'the marked copy is read again');
    next = answer(D1, 6000);
    f.advance(60_000);
    await f.open().load(spec as never);
    assert.equal(f.reads(), 3);
    f.advance(60_000);
    await f.open().load(spec as never);
    assert.equal(f.reads(), 3, 'a good saved copy is trusted');
  });
}

const P = 'workout-resource.v1:';
const keyOf = (path: string, query: [string, string][], day: string) => `${P}${JSON.stringify([path, query, day])}`;
const hasKey = async (f: { scope: { get: (k: string) => Promise<string | null> } }, key: string) =>
  (await f.scope.get(key)) !== null;

test('a marked answer set aside for a good copy saves nothing and sweeps nothing', async (t) => {
  let next: unknown = answer(D1, 6000);
  const f = await resourcesFor(t, () => next);
  const spec = bodyOverviewSpec(D1);
  const first = f.open();
  await first.load(spec as never);
  await first.sweepsSettled();
  // An earlier day's copy appears on disk (another run saved it); this run has swept nothing yet.
  const oldKey = keyOf('/api/body-metadata', [['overview', 'latest']], D0);
  await f.scope.set(oldKey, JSON.stringify({ origin: 'https://example.com', userId: 'one', savedAt: noon, cacheEpoch: 0, data: answer(D0, 5000) }));
  const resources = f.open();
  await resources.load(spec as never);
  f.advance(6 * 60_000);
  next = answer(D1, 1000, ['food']);
  await resources.load(spec as never);
  await resources.sweepsSettled();
  assert.equal(stepsOf(resources.state(spec as never).data), 6000);
  assert.equal(await hasKey(f, oldKey), true, 'the set-aside answer did not sweep');
  assert.equal(await hasKey(f, keyOf('/api/body-metadata', [['overview', 'latest']], D1)), true);
});

test('a marked answer saved with no good copy for its day removes earlier dates only, never a later one', async (t) => {
  let next: unknown = answer(D0, 6000);
  const f = await resourcesFor(t, () => next);
  const trend = (day: string, days: number) => bodyTrendSpec(day, days) as never;
  const keyFor = (day: string, days: number) => keyOf('/api/body-metadata', [['days', String(days)]], day);
  const resources = f.open();
  await resources.load(trend(D0, 41));
  await resources.load(trend('2026-12-11', 43));
  // The marked answer for D1 has no good copy of its own day to give way to: it is shown and saved.
  next = answer(D1, 2500, ['activity']);
  await resources.load(trend(D1, 42));
  await resources.sweepsSettled();
  assert.deepEqual((resources.state(trend(D1, 42)).data as { degraded?: string[] }).degraded, ['activity']);
  assert.equal(await hasKey(f, keyFor(D1, 42)), true, 'the marked copy is saved: it is what a reopen reads');
  // D0's copy is keyed to a day the clock has left; no reader opens it again (`bodyTrendSpec(today, ...)`).
  assert.equal(await hasKey(f, keyFor(D0, 41)), false);
  // The later day's good copy, which something can still read, stays.
  assert.equal(await hasKey(f, keyFor('2026-12-11', 43)), true);
});

// ---- HealthStore: the direct fetch -------------------------------------------------------------

function health(replies: () => unknown, start = noon) {
  const records = new Map<string, string>();
  const storage = {
    get: async (k: string) => records.get(k) ?? null,
    set: async (k: string, v: string) => void records.set(k, v),
    remove: async (k: string) => void records.delete(k),
  };
  let clock = start;
  let reads = 0;
  let n = 1;
  const posts: unknown[] = [];
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string) => {
      if (path === '/api/body-metadata') {
        reads++;
        return replies();
      }
      return [];
    },
    post: async (_path: string, body: unknown) => {
      if (offline.posts) throw new Error('offline');
      posts.push(body);
      return { processed: 1, errors: [] };
    },
  };
  const offline = { posts: false };
  const open = () =>
    new HealthStore(storage, connection, () => `10000000-0000-4000-8000-${String(n++).padStart(12, '0')}`, () => {}, () => clock);
  return { open, advance: (ms: number) => (clock += ms), reads: () => reads, posts: () => posts.length, offline };
}
const bodyOf = (s: HealthStore) => s.getSnapshot().body;

test('HealthStore keeps the body figures held for the day over a marked answer, for under half an hour', async () => {
  let next: unknown = answer(D1, 6000);
  const h = health(() => next);
  const store = h.open();
  await store.refresh();
  assert.equal(stepsOf(bodyOf(store)), 6000);
  h.advance(6 * 60_000);
  next = answer(D1, 2500, ['activity']);
  await store.refresh(true);
  assert.equal(stepsOf(bodyOf(store)), 6000);
  // Saved too: a restart opens the good copy.
  const restarted = h.open();
  await restarted.initialize();
  assert.equal(stepsOf(bodyOf(restarted)), 6000);
  // The view is read again through the backoff, not at once, and a good answer then replaces it.
  const before = h.reads();
  await store.refresh();
  assert.equal(h.reads(), before, 'inside the backoff');
  h.advance(31_000);
  next = answer(D1, 7000);
  await store.refresh();
  assert.equal(stepsOf(bodyOf(store)), 7000);
  assert.equal(bodyOf(store)?.degraded, undefined);
});

test('HealthStore: after half an hour, on another day, or with the clock set back, the newer answer shows', async () => {
  for (const [advance, newest] of [
    [HELD_COPY_MS + 60_000, 'late'],
    [15 * 3_600_000, 'next day'],
    [-60_000, 'clock back'],
  ] as const) {
    let next: unknown = answer(D1, 6000);
    const h = health(() => next);
    const store = h.open();
    await store.refresh();
    h.advance(advance);
    next = answer(D1, 2500, ['activity']);
    await store.refresh(true);
    assert.equal(stepsOf(bodyOf(store)), 2500, newest);
    assert.deepEqual(bodyOf(store)?.degraded, ['activity'], newest);
  }
});

test('HealthStore: with no good copy the marked answer is shown, saved, and read again on reopening', async () => {
  let next: unknown = answer(D1, 2500, ['food']);
  const h = health(() => next);
  const store = h.open();
  await store.refresh();
  assert.equal(stepsOf(bodyOf(store)), 2500);
  const reopened = h.open();
  await reopened.initialize();
  assert.deepEqual(bodyOf(reopened)?.degraded, ['food']);
  const before = h.reads();
  await reopened.refresh();
  assert.equal(h.reads(), before + 1, 'read again at once, not trusted for five minutes');
  next = answer(D1, 6000);
  h.advance(31_000);
  await reopened.refresh();
  assert.equal(stepsOf(bodyOf(reopened)), 6000);
  const trusted = h.open();
  await trusted.initialize();
  const reads = h.reads();
  await trusted.refresh();
  assert.equal(h.reads(), reads, 'a good saved copy is trusted');
});

test('a weigh-in that has not uploaded yet stays laid over the held copy when a marked answer arrives', async () => {
  let next: unknown = answer(D1, 6000);
  const h = health(() => next);
  const store = h.open();
  await store.refresh();
  next = answer(D1, 2500, ['activity']);
  h.offline.posts = true; // reads still work; the upload does not go through
  await store.logMetric('weightKg', 79.4, D1);
  await store.sync().catch(() => undefined);
  const shown = () => overlayBody(bodyOf(store), store.getSnapshot().operations, D1)!;
  assert.equal(shown().today!.weightKg, 79.4);
  assert.equal(h.posts(), 0);
  // Nothing of the person's own is waiting on this answer, so it is set aside for the good copy.
  h.advance(6 * 60_000);
  await store.refresh(true);
  assert.equal(stepsOf(bodyOf(store)), 6000);
  assert.equal(shown().today!.weightKg, 79.4);
});

// The first review's defect: the readback after an upload took "marked" for "not confirmed", so the
// weigh-in looked unsent and the water entry queued behind it was never posted while the mark lasted.
test('uploads are confirmed while the route answers marked: nothing is left queued and no notice shows', async () => {
  // The server here keeps what is posted to it, as the real one does.
  let weightKg = 80;
  let waterMl = 0;
  let marked = false;
  const h = health(() => ({
    ...answer(D1, marked ? 2500 : 6000, marked ? ['activity'] : undefined),
    today: { ...row(D1, marked ? 2500 : 6000, weightKg), waterMl },
    latestWeightKg: weightKg,
  }));
  const store = h.open();
  await store.refresh();
  marked = true;
  await store.logMetric('weightKg', 79.4, D1);
  await store.addWater(250, D1);
  weightKg = 79.4; // what the two posts below will have written by the time each is read back
  waterMl = 250;
  await store.sync();
  const state = store.getSnapshot();
  assert.equal(h.posts(), 2, 'both changes were posted');
  assert.deepEqual(state.operations, [], 'and both left the queue');
  assert.equal(state.error ?? null, null);
  assert.equal(state.bodyError ?? null, null);
  const shown = overlayBody(bodyOf(store), state.operations, D1)!;
  assert.equal(shown.today!.weightKg, 79.4, 'the weigh-in is on screen once, from the answer that carries it');
  assert.equal(shown.today!.waterMl, 250);
  // The answer that carried the person's own changes was let through, mark and all, and is read again soon.
  assert.deepEqual(bodyOf(store)?.degraded, ['activity']);
  marked = false;
  h.advance(6 * 60_000);
  await store.refresh();
  assert.equal(bodyOf(store)?.degraded, undefined);
  assert.equal(stepsOf(bodyOf(store)), 6000);
});

test('a change made since the held copy (a food logged) lets the marked answer through, so it shows', async () => {
  let next: unknown = answer(D1, 6000);
  const h = health(() => next);
  const store = h.open();
  await store.refresh();
  h.advance(60_000);
  // A food written elsewhere invalidated the body figures: the held copy predates it.
  next = answer(D1, 6500, ['heart rate']);
  await store.invalidateRecords();
  assert.equal(stepsOf(bodyOf(store)), 6500);
});
