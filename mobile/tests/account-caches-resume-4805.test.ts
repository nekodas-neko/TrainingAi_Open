import assert from 'node:assert/strict';
import test from 'node:test';
import { AccountSession, type AuthPlatform } from '../src/features/account/session.ts';
import { registerAccountCache } from '../src/core/account-caches.ts';

// #4805: held per-account caches go on a wipe or an account switch, not on every return to the app.
const origin = 'https://example.com';

async function session(t: test.TestContext, serverEpoch: number) {
  const storage = new Map<string, string>([
    ['fitnessai.session.v1', JSON.stringify({ origin, userId: 'user-one', accessToken: 'live', expiresAt: Math.floor(Date.now() / 1000) + 3600 })],
    ['fitnessai.device.v1', JSON.stringify({ origin, userId: 'user-one', epoch: 0 })],
  ]);
  const platform = {
    get: async (k: string) => storage.get(k) ?? null,
    set: async (k: string, v: string) => void storage.set(k, v),
    remove: async (k: string) => void storage.delete(k),
    random: async () => 'S'.repeat(43),
    challenge: async () => 'S'.repeat(43),
    open: async () => ({ type: 'cancel' }),
    dismiss() {},
    wipeAccountData: async () => {},
    clearAccountData: async () => {},
  } as unknown as AuthPlatform;
  let epoch = 0;
  t.mock.method(globalThis, 'fetch', async (u: unknown) => {
    const url = String(u);
    const body = url.includes('data-epoch') ? { epoch } : { user: { id: 'user-one', email: 'person@example.com', name: null, timezone: 'UTC' } };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  let cleared = 0;
  registerAccountCache(() => {
    cleared++;
  });
  const s = new AccountSession(origin, platform);
  await s.initialize(null);
  const atStart = cleared;
  epoch = serverEpoch;
  await s.refresh();
  return { atStart, afterRefresh: cleared };
}

test('a plain resume (same owner, same epoch) leaves the held caches alone', async (t) => {
  const { atStart, afterRefresh } = await session(t, 0);
  assert.equal(atStart, 0, 'opening as the same account clears nothing');
  assert.equal(afterRefresh, 0, 'returning to the app clears nothing');
});

test('a wipe (the server reset the account) clears them', async (t) => {
  const { afterRefresh } = await session(t, 1);
  assert.ok(afterRefresh >= 1);
});
