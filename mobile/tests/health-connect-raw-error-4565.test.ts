import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HealthConnectImportStore } from '../src/features/health/data/HealthConnectImportStore.ts';
import { syncNowRunner } from '../src/core/sync/deadline.ts';
import type { HealthConnectReader } from '../src/integrations/health-connect/types.ts';

// #4565 review: the Health Connect import published `error.message` whole, so a transport error's host
// name reached Data & Sync (the Import history notice, the header icon and the Sync now reason).
const RAW =
  'fetch failed: java.net.UnknownHostException: Unable to resolve host "api.made-up-host.example": No address associated with hostname';
const HOST = /made-up-host|UnknownHost|java\.|:\/\//i;

function fixture(failWith: () => Error, where: 'read' | 'save') {
  const saved = new Map<string, string>();
  let failing = false;
  const storage = {
    get: async (key: string) => saved.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (failing && where === 'save') throw failWith();
      saved.set(key, value);
    },
    remove: async (key: string) => void saved.delete(key),
  };
  const reader: HealthConnectReader = {
    permissions: async () => ['Steps'],
    request: async () => ['Steps'],
    historyPermission: async () => {},
    hasHistoryPermission: async () => false,
    history: async () => ({ records: [], pageToken: null, skipped: 0 }),
    changes: async () => {
      if (where === 'read') throw failWith();
      return { records: [], deleted: [], token: 't', expired: false, more: false, skipped: 0 };
    },
  } as HealthConnectReader;
  const connection = {
    origin: 'https://example.com',
    userId: 'account-one',
    timezone: 'Australia/Brisbane',
    get: async () => ({}),
    post: async () => ({ measurements: 0, nights: 0, days: 0, heartRate: 0, hrv: null, completedAt: new Date().toISOString() }),
  };
  const store = new HealthConnectImportStore(storage, connection, reader, () => {}, () => Date.now());
  return { store, fail: () => void (failing = true) };
}

test('a sync that fails with a raw transport message shows a plain reason, not the host', async () => {
  const f = fixture(() => new Error(RAW), 'read');
  await f.store.setEnabled(true);
  await f.store.run(true);
  const { error } = f.store.getSnapshot();
  assert.ok(error, 'the failure is stated');
  assert.doesNotMatch(error, HOST);
  assert.match(error, /Could not sync Health Connect/);
  assert.match(error, /no connection/);
});

test('saving the switch with a raw failure shows a plain reason, not the host', async () => {
  const f = fixture(() => new Error(RAW), 'save');
  await f.store.initialize();
  f.fail();
  await assert.rejects(f.store.setEnabled(true));
  const { error } = f.store.getSnapshot();
  assert.ok(error);
  assert.doesNotMatch(error, HOST);
  assert.match(error, /Could not save Health Connect preferences/);
});

test('our own sentences still pass through unchanged', async () => {
  const f = fixture(() => new Error('Saved Health Connect data is unavailable. Reopen the app to retry.'), 'read');
  await f.store.setEnabled(true);
  await f.store.run(true);
  assert.equal(f.store.getSnapshot().error, 'Saved Health Connect data is unavailable. Reopen the app to retry.');
});

test('Sync now lists a step that threw a raw message by a plain reason, never a host, URL or stack', async () => {
  const view = { error: null as string | null };
  const run = syncNowRunner({
    setBusy: () => {},
    setError: (e) => void (view.error = e),
    setMessage: () => {},
    setFinishedAt: () => {},
  });
  for (const raw of [
    RAW,
    'Request to https://api.made-up-host.example/api/x failed',
    'Boom\n    at fetchIt (file:///app/index.js:1:2)',
    'getaddrinfo ENOTFOUND api.made-up-host.example',
  ]) {
    await run(async (board) => {
      await board.step('Health Connect', async () => {
        throw new Error(raw);
      });
      return 'Sync finished.';
    });
    assert.ok(view.error, raw);
    assert.doesNotMatch(view.error, /made-up-host|UnknownHost|java\.|:\/\/|\n|\bat fetchIt/i, raw);
    assert.match(view.error, /Health Connect \(/);
  }
});
