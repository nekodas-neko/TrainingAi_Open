// #4725: a saved record that stops parsing no longer closes a whole store. A cached server answer
// is dropped and read again; a person's own data (a recording, a journal) is copied aside first.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AccountConnection } from '../src/features/account/session.ts';

const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function memory() {
  const values = new Map<string, string>();
  return {
    values,
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
}
type Mutation = { id: string };
const origin = 'https://example.com';
const day = '2026-10-10';
const clockStart = Date.parse('2026-10-10T12:00:00Z');

test('health: a cached body answer that no longer parses is dropped and read again; the queue opens', async () => {
  const { HealthStore } = await import('../src/features/health/data/HealthStore.ts');
  const { bodySpec } = await import('../src/features/health/data/models.ts');
  const storage = memory();
  const op = {
    id: id(1),
    domain: 'body_metrics',
    date: day,
    payload: { weightKg: 80 },
    acknowledged: false,
    attempted: true,
  };
  storage.values.set(
    'health-records.v1',
    JSON.stringify({
      version: 1,
      origin,
      userId: 'one',
      body: { shapeFromTheFuture: true },
      sleep: [{ nope: 1 }],
      bodyAt: clockStart,
      sleepAt: clockStart,
      operations: [op],
    }),
  );
  const pushed: string[] = [];
  const reads: string[] = [];
  const body = bodySpec(day).schema.parse({ today: { date: day }, recent: [{ date: day }] });
  const connection = {
    origin,
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string) => {
      reads.push(path);
      return path.includes('sleep') ? [] : body;
    },
    post: async (_path: string, envelope: unknown) => {
      pushed.push((envelope as { mutations: Mutation[] }).mutations[0].id);
      return { processed: 1, errors: [] };
    },
  } as unknown as AccountConnection;
  let seq = 60;
  const store = new HealthStore(storage, connection, () => id(seq++), () => {}, () => clockStart);
  await store.initialize();
  assert.equal(store.getSnapshot().ready, true);
  assert.equal(store.getSnapshot().body, null);
  await store.sync();
  assert.deepEqual(pushed, [id(1)], 'the queued change uploads');
  await store.refresh(true);
  assert.ok(reads.some((path) => path.includes('body')), 'body is read again');
  assert.notEqual(store.getSnapshot().body, null);
});

test('home: one unreadable queued change is set aside, the rest upload and new writes work', async () => {
  const { HomeStore } = await import('../src/features/home/data/HomeStore.ts');
  const { UNREADABLE_LABEL } = await import('../src/core/sync/unreadable.ts');
  const storage = memory();
  const rest = (n: number, date: string, extra: Record<string, unknown> = {}) => ({
    kind: 'rest',
    id: id(n),
    date,
    resting: true,
    ...extra,
  });
  const bad = rest(2, '2026-10-11', { resting: 'a shape from a newer build' });
  storage.values.set(
    'home.v1',
    JSON.stringify({
      version: 1,
      origin,
      userId: 'one',
      moods: {},
      preferences: {},
      savedAt: {},
      operations: [rest(1, '2026-10-10'), bad, rest(3, '2026-10-12')],
    }),
  );
  const rests = new Set<string>();
  const posted: string[] = [];
  const connection = {
    origin,
    userId: 'one',
    get: async (_path: string, query?: { from: string }) => ({
      dates: [...rests].filter((date) => date === query?.from),
    }),
    post: async (_path: string, body: unknown) => {
      const { date } = body as { date: string };
      posted.push(date);
      rests.add(date);
      return {};
    },
  } as unknown as AccountConnection;
  let seq = 70;
  const store = new HomeStore(storage, connection, () => id(seq++), () => {}, () => clockStart);
  await store.initialize();
  assert.equal(store.getSnapshot().ready, true);
  await store.sync();
  assert.deepEqual(posted, ['2026-10-10', '2026-10-12']);
  await store.chooseRestDay('2026-10-13', true); // a new write is accepted
  await store.sync();
  assert.deepEqual(posted, ['2026-10-10', '2026-10-12', '2026-10-13']);
  const stored = JSON.parse(storage.values.get('home.v1')!);
  assert.deepEqual(stored.unreadable.map((entry: { raw: unknown }) => entry.raw), [bad]);
  const listed = store.failed();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].label, UNREADABLE_LABEL);
  await store.discardRejected(listed[0].id, true);
  assert.equal(JSON.parse(storage.values.get('home.v1')!).unreadable.length, 0);
});
