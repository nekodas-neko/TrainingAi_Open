import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { HistoryDownload, type HistoryDomain } from '../src/core/sync/HistoryDownload.ts';
import { historyDomains } from '../src/features/settings/data/history-domains.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { sqliteFixture } from './storage-fixture.ts';

const origin = 'https://example.com';
const anchor = '2026-10-19';
const cursorKey = 'history-download.v1';

async function open(t: { after(fn: () => void): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const scope = storage.account(origin, 'one');
  const writes: string[] = [];
  const counted = new Proxy(scope, {
    get(target, prop, receiver) {
      if (prop === 'set') {
        return (key: string, value: string) => {
          writes.push(key);
          return target.set(key, value);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  return { scope, counted, writes, db };
}
function server(userId = 'one') {
  const state = { reads: [] as string[], offline: false };
  const connection = {
    origin,
    userId,
    timezone: 'Australia/Brisbane',
    get: async (path: string, query?: Record<string, string>): Promise<unknown> => {
      if (state.offline) throw new Error('offline');
      state.reads.push(`${path}?${new URLSearchParams(query).toString()}`);
      if (path === '/api/day-log') return { date: query!.date, exercises: [] };
      throw new Error(`Unexpected ${path}`);
    },
    post: async () => {
      throw new Error('offline');
    },
  };
  return { state, connection };
}
const dayDomains = (resources: WorkoutResources, days: number): HistoryDomain[] =>
  historyDomains({ anchor, days }, { resources, nutrition: null }).filter((d) => d.id === 'days');
const cursorWrites = (writes: string[]) => writes.filter((k) => k === cursorKey).length;
const savedDays = (db: ReturnType<typeof sqliteFixture>) =>
  (
    db.connection
      .prepare('SELECT key FROM local_values WHERE key LIKE ?')
      .all('%workout-resource.v1:["/api/day-log"%') as { key: string }[]
  ).length;

test('a 30-day restore writes its cursor about a tenth as often (#4483)', async (t) => {
  const { scope, counted, writes } = await open(t);
  const remote = server();
  const download = new HistoryDownload(counted, remote.connection, () =>
    dayDomains(new WorkoutResources(scope, remote.connection), 30),
  );
  await download.start({ anchor, days: 30 });
  assert.equal(download.getSnapshot().status, 'complete');
  assert.equal(download.getSnapshot().done, 30);
  // Start, three batches of ten, the finish: not one write per day (31 before).
  assert.ok(cursorWrites(writes) <= 5, `cursor writes: ${cursorWrites(writes)}`);
});

test('every way a run can stop resumes with each day saved once and none skipped (#4483)', async (t) => {
  for (const stop of ['offline', 'cancel', 'run-long', 'killed'] as const) {
    const { scope, counted, db } = await open(t);
    const remote = server();
    const resources = new WorkoutResources(scope, remote.connection);
    let clock = 0;
    let gate = () => {};
    const make = (days: HistoryDomain[]) =>
      days.map((domain) => ({
        ...domain,
        fetch: async (date: string) => {
          if (date === '2026-10-04') {
            if (stop === 'offline') remote.state.offline = true;
            if (stop === 'run-long') clock = 11 * 60_000;
            if (stop === 'cancel' || stop === 'killed') {
              await new Promise<void>((resolve) => (gate = resolve));
            }
          }
          await domain.fetch(date);
        },
      }));
    const realNow = Date.now;
    Date.now = () => realNow() + clock;
    try {
      const first = new HistoryDownload(counted, remote.connection, () => make(dayDomains(resources, 30)));
      const run = first.start({ anchor, days: 30 });
      await new Promise((resolve) => setTimeout(resolve, 60));
      if (stop === 'cancel') await first.cancel();
      if (stop === 'killed') first.stop();
      gate();
      await run;
      clock = 0;
      remote.state.offline = false;
      const firstReads = remote.state.reads.length;
      remote.state.reads.length = 0;
      const second = new HistoryDownload(scope, remote.connection, () =>
        dayDomains(new WorkoutResources(scope, remote.connection), 30),
      );
      await second.initialize();
      await second.resume();
      assert.equal(second.getSnapshot().status, 'complete', stop);
      assert.equal(second.getSnapshot().done, 30, stop);
      assert.equal(second.getSnapshot().skipped, 0, stop);
      assert.equal(savedDays(db), 30, stop);
      // Re-read at most the ten unwritten keys; each of the rest is read once in all.
      assert.ok(firstReads + remote.state.reads.length <= 30 + 10, `${stop}: ${firstReads}+${remote.state.reads.length}`);
    } finally {
      Date.now = realNow;
    }
  }
});

test('a day read twice ends identical (#4483)', async (t) => {
  const { scope, db } = await open(t);
  const remote = server();
  const resources = new WorkoutResources(scope, remote.connection, () => 1_000_000);
  const [days] = dayDomains(resources, 1);
  await days.fetch(anchor);
  const read = () =>
    (db.connection.prepare('SELECT value FROM local_values WHERE key LIKE ?').get(
      '%workout-resource.v1:["/api/day-log"%',
    ) as { value: string }).value;
  const once = read();
  await days.fetch(anchor);
  assert.equal(read(), once);
  assert.equal(savedDays(db), 1);
});

test('a day saved within its life is not read again; an old or other-account copy is (#4483)', async (t) => {
  const { scope, db } = await open(t);
  const remote = server();
  let now = 1_000_000;
  const resources = new WorkoutResources(scope, remote.connection, () => now);
  const [days] = dayDomains(resources, 1);
  await days.fetch(anchor);
  assert.equal(remote.state.reads.length, 1);
  now += 60_000;
  await days.fetch(anchor);
  assert.equal(remote.state.reads.length, 1, 'fresh copy skipped');
  now += 31 * 60_000;
  await days.fetch(anchor);
  assert.equal(remote.state.reads.length, 2, 'copy past its life is read');
  // A copy another account saved is never trusted.
  const other = server('two');
  const foreign = new WorkoutResources(scope, other.connection, () => now);
  await dayDomains(foreign, 1)[0].fetch(anchor);
  assert.equal(other.state.reads.length, 1);
  assert.equal(savedDays(db), 1);
});

test('a saved copy that does not hold a full day is read again, not skipped (#4483)', async (t) => {
  const { scope, db } = await open(t);
  const remote = server();
  const resources = new WorkoutResources(scope, remote.connection, () => 1_000_000);
  const [days] = dayDomains(resources, 1);
  await days.fetch(anchor);
  db.connection
    .prepare("UPDATE local_values SET value = json_set(value, '$.data', json('{\"date\":\"x\"}')) WHERE key LIKE ?")
    .run('%workout-resource.v1:["/api/day-log"%');
  remote.state.reads.length = 0;
  await days.fetch(anchor);
  assert.equal(remote.state.reads.length, 1);
});
