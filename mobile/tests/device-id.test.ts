// The device id has its own key, so asking for it never touches the device record.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEVICE_ID_KEY,
  LEGACY_DEVICE_ID_KEY,
  resolveDeviceId,
} from '../src/features/account/device-id.ts';
import { DEVICE_RECORD_KEY, parseDeviceRecord, reconcileDevice } from '../src/features/account/device-record.ts';

const origin = 'https://example.com';
function fake() {
  const store = new Map<string, string>();
  let n = 0;
  return {
    store,
    deps: {
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => void store.set(k, v),
      random: async () => `minted-id-${++n}`,
    },
  };
}

test('device() then reconcileDevice on one store keeps the record: no wipe at epoch above 0', async () => {
  const { store, deps } = fake();
  store.set(DEVICE_RECORD_KEY, JSON.stringify({ origin, userId: 'u1', epoch: 7 }));
  await resolveDeviceId(deps);
  const wipes: unknown[] = [];
  const out = await reconcileDevice(
    { read: () => deps.get(DEVICE_RECORD_KEY), write: (v) => deps.set(DEVICE_RECORD_KEY, v), wipe: async (o, u) => void wipes.push([o, u]) },
    origin, 'u1', 7,
  );
  assert.equal(out.outcome, 'ok');
  assert.deepEqual(wipes, []);
  assert.equal(parseDeviceRecord(store.get(DEVICE_RECORD_KEY) ?? null)?.epoch, 7);
});

test('signing out and in twice keeps one device id', async () => {
  const { deps } = fake();
  const first = await resolveDeviceId(deps);
  assert.equal(await resolveDeviceId(deps), first);
  assert.equal(await resolveDeviceId(deps), first);
});

test('an install with only an old-style id keeps it, and the old key is not rewritten', async () => {
  const { store, deps } = fake();
  store.set(LEGACY_DEVICE_ID_KEY, 'old-install-id-1234');
  assert.equal(await resolveDeviceId(deps), 'old-install-id-1234');
  assert.equal(store.get(DEVICE_ID_KEY), 'old-install-id-1234');
  assert.equal(store.get(LEGACY_DEVICE_ID_KEY), 'old-install-id-1234');
});

test('a record under the old key is not taken as an id and is left intact', async () => {
  const { store, deps } = fake();
  const rec = JSON.stringify({ origin, userId: 'u1', epoch: 3 });
  store.set(LEGACY_DEVICE_ID_KEY, rec);
  const id = await resolveDeviceId(deps);
  assert.equal(id, 'minted-id-1');
  assert.equal(store.get(LEGACY_DEVICE_ID_KEY), rec);
});
