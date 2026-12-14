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
