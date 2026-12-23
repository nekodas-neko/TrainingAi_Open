// #5012. The push stores a body entry without a value it does not accept and says so in `warnings`.
// The phone confirmed the change and removed it, so the person was never told. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VALUE_DISCARDED_WARNING_PREFIX } from '@trainingai/shared/errors';
import { HealthStore } from '../src/features/health/data/HealthStore.ts';

const D1 = '2026-12-10';
const noon = Date.parse('2026-12-10T02:00:00Z');

async function logWeight(warning: string | null) {
  const records = new Map<string, string>();
  const storage = {
    get: async (k: string) => records.get(k) ?? null,
    set: async (k: string, v: string) => void records.set(k, v),
    remove: async (k: string) => void records.delete(k),
  };
  let sent = 0;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async () => [],
    post: async (_path: string, body: unknown) => {
      sent++;
      const [{ id }] = (body as { mutations: { id: string }[] }).mutations;
      return { processed: 1, errors: [], ...(warning ? { warnings: [{ id, warning }] } : {}) };
    },
  };
  const store = new HealthStore(storage, connection, () => '10000000-0000-4000-8000-000000000001', () => {}, () => noon);
  await store.initialize();
  await store.logMetric('weightKg', 80, D1);
  await store.sync();
  assert.equal(sent, 1);
  return store.getSnapshot().setAside;
}

test('a discarded value is said in the not-saved notes, without naming the value', async () => {
  assert.deepEqual(await logWeight(`${VALUE_DISCARDED_WARNING_PREFIX}weightKg=80`), [
    'Part of one weight entry was not saved: the server does not accept that value.',
  ]);
});

test('an ordinary answer says nothing', async () => {
  assert.deepEqual(await logWeight(null), []);
});
