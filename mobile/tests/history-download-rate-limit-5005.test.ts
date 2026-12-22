// #5005 — a history download that meets a 429 waits for Retry-After and carries on from the same
// key. The wait ends on background, account change and cancel, and it is never endless.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/features/account/api/client.ts';
import { HistoryDownload, HISTORY_RATE_WAITS, type HistoryDomain } from '../src/core/sync/HistoryDownload.ts';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { historyDomains } from '../src/features/settings/data/history-domains.ts';
import { NutritionStore } from '../src/features/nutrition/data/NutritionStore.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { sqliteFixture } from './storage-fixture.ts';

const limited = (retryAfterMs?: number) => Object.assign(new ApiError(429), { retryAfterMs });
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const plan = { anchor: '2026-10-19', days: 30 };
const keys = ['a', 'b', 'c'];

/** A download of three keys. `answers` are thrown in turn by reads of `b`; waits are held or instant. */
async function download(t: { after(fn: () => void): void }, answers: () => Error | undefined, held = false) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  const reads: string[] = [];
  const waits: number[] = [];
  let release = () => {};
  const domain: HistoryDomain = {
    id: 'food',
    label: 'Food logs',
    unit: 'day',
    keys,
    fetch: async (key) => {
      reads.push(key);
      const failure = key === 'b' ? answers() : undefined;
      if (failure) throw failure;
    },
  };
  const run = new HistoryDownload(
    storage,
    { origin: 'https://example.com', userId: 'one' },
    () => [domain],
    (ms) => {
      waits.push(ms);
      return held ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
    },
  );
  return { run, reads, waits, release: () => release() };
}
const queue = (...failures: Error[]) => () => failures.shift();

test('it waits what the server asks and carries on from the same key', async (t) => {
  const { run, reads, waits } = await download(t, queue(limited(12_000), limited(), limited(1_000)));
  await run.start(plan);
  assert.equal(run.getSnapshot().status, 'complete');
  assert.equal(run.getSnapshot().skipped, 0);
  assert.deepEqual(reads, ['a', 'b', 'b', 'b', 'b', 'c']);
  // As asked; a minute when it names no time; never under five seconds.
  assert.deepEqual(waits, [12_000, 60_000, 5_000]);
});

test('a limit that never lifts pauses the download instead of looping', async (t) => {
  const { run, reads } = await download(t, () => limited(10_000));
  await run.start(plan);
  assert.equal(run.getSnapshot().status, 'failed');
  assert.match(run.getSnapshot().error!, /busy/);
  assert.equal(run.getSnapshot().done, 1);
  assert.equal(reads.filter((key) => key === 'b').length, HISTORY_RATE_WAITS + 1);
});

test('going to the background ends the wait, and the return carries on', async (t) => {
  const { run, reads } = await download(t, queue(limited(60_000)), true);
  const started = run.start(plan);
  await settle();
  assert.equal(run.getSnapshot().status, 'running');
  run.background();
  await started;
  assert.equal(run.getSnapshot().status, 'failed');
  assert.deepEqual(reads, ['a', 'b']);
  await run.resumeIfInterrupted();
  assert.equal(run.getSnapshot().status, 'complete');
  assert.deepEqual(reads, ['a', 'b', 'b', 'c']);
});

test('an account change or a cancel ends the wait with no further read', async (t) => {
  for (const how of ['stop', 'cancel'] as const) {
    const { run, reads, release } = await download(t, queue(limited(60_000)), true);
    const started = run.start(plan);
    await settle();
    await run[how]();
    await started;
    release();
    await settle();
    assert.deepEqual(reads, ['a', 'b'], how);
  }
});

test('a 429 on a food log reaches the download through the nutrition store', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let refusals = 1;
  const reads: string[] = [];
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string, query?: Record<string, string>): Promise<unknown> => {
      if (path === '/api/nutrition/meal-types') return [];
      reads.push(`${path} ${query?.date}`);
      if (refusals-- > 0) throw limited(7_000);
      return [];
    },
    post: async () => {
      throw new Error('offline');
    },
  };
  const nutrition = new NutritionStore(storage, connection, () => crypto.randomUUID());
  await nutrition.initialize();
  const waits: number[] = [];
  const run = new HistoryDownload(
    storage,
    connection,
    (saved) =>
      historyDomains(saved, {
        resources: new WorkoutResources(storage, connection),
        nutrition,
      }).filter((domain) => domain.id === 'food'),
    async (ms) => void waits.push(ms),
  );
  await run.start({ anchor: plan.anchor, days: 2 });
  assert.equal(run.getSnapshot().status, 'complete');
  assert.deepEqual(waits, [7_000]);
  assert.deepEqual(reads, [
    '/api/nutrition/food-logs 2026-10-19',
    '/api/nutrition/food-logs 2026-10-19',
    '/api/nutrition/food-logs 2026-10-18',
  ]);
});
