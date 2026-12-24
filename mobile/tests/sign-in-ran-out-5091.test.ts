// #5091: a sign-in that worked before and then expired says so, and what waits to be uploaded is
// still on the phone and goes up after signing in as the same account. Made-up accounts and values.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { AccountSession, RAN_OUT_MESSAGE, type AuthPlatform, type AccountConnection } from '../src/features/account/session.ts';
import { DEVICE_RECORD_KEY } from '../src/features/account/device-record.ts';
import { HealthStore } from '../src/features/health/data/HealthStore.ts';
import { HomeStore } from '../src/features/home/data/HomeStore.ts';
import { countUnsentChanges, unsentAcross } from '../src/features/settings/data/unsent-changes.ts';
import { sqliteFixture } from './storage-fixture.ts';

const origin = 'https://example.com';
const SESSION_KEY = 'fitnessai.session.v1';
const flush = () => new Promise((resolve) => setImmediate(resolve));
const now = () => Math.floor(Date.now() / 1000);
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const refreshToken = 'r'.repeat(43);

const saved = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    origin, userId: 'user-a', accessToken: 'old-token', expiresAt: now() - 40 * 86_400,
    refreshToken, refreshExpiresAt: now() - 10 * 86_400, ...over,
  });

async function phone(t: TestContext, stored: string | null) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const secure = new Map<string, string>([[DEVICE_RECORD_KEY, JSON.stringify({ origin, userId: 'user-a', epoch: 0 })]]);
  if (stored) secure.set(SESSION_KEY, stored);
  const wiped: (string | null)[] = [];
  const pushed: unknown[] = [];
  const server = { user: 'user-a', refresh: 401, pending: false, offline: false };
  const platform: AuthPlatform = {
    get: async (k) => secure.get(k) ?? null,
    set: async (k, v) => void secure.set(k, v),
    remove: async (k) => void secure.delete(k),
    random: async () => 'S'.repeat(43),
    challenge: async () => 'S'.repeat(43),
    open: async () => ({ type: 'cancel' }),
    appleSignIn: async (_nonce, state) => ({ identityToken: 'made-up', state }),
    wipeAccountData: async (_o, userId) => void wiped.push(userId),
    unsentAccountChanges: async (_o, keep) =>
      unsentAcross(
        keep === 'user-a' ? [] : [await countUnsentChanges(storage.account(origin, 'user-a'), origin, 'user-a')],
      ),
    dismiss() {},
  };
  t.mock.method(globalThis, 'fetch', async (input: URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    if (server.offline) throw new TypeError('offline');
    if (path === '/api/auth/native-session/refresh') return json({ error: 'invalid_refresh_token' }, server.refresh);
    if (path === '/api/auth/apple/begin')
      return json({ attemptId: '1aaad26d-22ef-4b26-98ba-d55d2d166f70', nonce: 'n'.repeat(43) });
    if (path === '/api/auth/apple/complete')
      return server.pending
        ? json({ error: 'account_pending', code: 'account_pending' }, 403)
        : json({ ok: true, tokenType: 'Bearer', accessToken: 'new-token', expiresAt: now() + 3600 });
    if (path === '/api/account/data-epoch') return json({ epoch: 0 });
    if (path === '/api/sync/push') {
      const { mutations } = JSON.parse(String(init!.body));
      pushed.push(...mutations);
      return json({ processed: mutations.length, errors: [] });
    }
    if (path === '/api/log-rest-day') {
      if (init?.method === 'POST') pushed.push(JSON.parse(String(init.body)));
      return json({ ok: true, dates: ['2026-03-02'] });
    }
    return json({
      user: { id: server.user, email: 'a@example.com', name: 'Ash', timezone: null, isActive: true },
      signInProviders: ['apple'],
    });
  });
  const open = async () => {
    const session = new AccountSession(origin, platform);
    await session.initialize(null);
    return session;
  };
  return { storage, secure, wiped, pushed, server, open };
}

/** Changes made with the features' own stores while the server cannot be reached. */
async function queueOffline(scope: ReturnType<Awaited<ReturnType<typeof createLocalStorage>>['account']>) {
  const offline = async () => {
    throw new Error('offline');
  };
  const connection = { origin, userId: 'user-a', timezone: null, get: offline, post: offline, patch: offline } as unknown as AccountConnection;
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const health = new HealthStore(scope, connection, id);
  await health.initialize();
  await health.logMetric('weightKg', 70, '2026-03-02');
  const home = new HomeStore(scope, connection, id);
  await home.initialize();
  await home.chooseRestDay('2026-03-02', true);
  await flush();
}

test('the words', () => {
  assert.equal(RAN_OUT_MESSAGE,
    'Your sign-in ran out. Sign in again to carry on. Anything not uploaded yet is still on this phone.');
});

test('expired while away: said at launch, and again after a restart, offline too', async (t) => {
  const f = await phone(t, saved());
  f.server.offline = true;
  const session = await f.open();
  assert.equal(session.state.status, 'signedOut');
  assert.equal(session.state.ranOut, true);
  assert.equal(f.secure.has(SESSION_KEY), false);
  assert.equal((await f.open()).state.ranOut, true);
});

test('refused by the server after its time was up is the same', async (t) => {
  const f = await phone(t, saved({ expiresAt: now() + 60 }));
  const session = await f.open();
  assert.equal(session.state.status, 'signedOut');
  assert.equal(session.state.ranOut, true);
});

test('not on a first start, a revoked or switched-off account, a sign-in never finished, or offline', async (t) => {
  await t.test('first start', async (t) => {
    assert.equal((await (await phone(t, null)).open()).state.ranOut, false);
  });
  await t.test('refused while the sign-in still had time', async (t) => {
    const f = await phone(t, saved({ expiresAt: now() + 60, refreshExpiresAt: now() + 86_400 }));
    const session = await f.open();
    assert.equal(session.state.status, 'signedOut');
    assert.equal(session.state.ranOut, false);
  });
  await t.test('a sign-in that never read its account', async (t) => {
    assert.equal((await (await phone(t, saved({ userId: null }))).open()).state.ranOut, false);
  });
  await t.test('offline with a sign-in that still has time', async (t) => {
    const f = await phone(t, saved({ refreshExpiresAt: now() + 86_400 }));
    f.server.offline = true;
    const session = await f.open();
    assert.equal(session.state.hasSession, true);
    assert.equal(session.state.ranOut, false);
  });
  await t.test('an account that turns out to be switched off', async (t) => {
    const f = await phone(t, saved());
    f.server.pending = true;
    const session = await f.open();
    await session.signInWithApple();
    assert.equal(session.state.message, 'Your account is awaiting approval.');
    assert.equal(session.state.ranOut, false);
    assert.equal((await f.open()).state.ranOut, false);
  });
});

test('not after the person signs out', async (t) => {
  const f = await phone(t, saved());
  const session = await f.open();
  await session.signInWithApple();
  await session.signOut();
  assert.equal(session.state.ranOut, false);
  assert.equal((await f.open()).state.ranOut, false);
});

test('what was not uploaded survives the expiry and goes up after the same account signs in', async (t) => {
  const f = await phone(t, saved());
  const scope = f.storage.account(origin, 'user-a');
  await queueOffline(scope);
  const session = await f.open();
  assert.equal(session.state.ranOut, true);
  assert.equal((await countUnsentChanges(scope, origin, 'user-a')).count, 2);

  await session.signInWithApple();
  assert.equal(session.state.status, 'signedIn');
  assert.equal(session.state.ranOut, false);
  assert.equal(session.state.unsentSwitch, null);
  assert.deepEqual(f.wiped, []);

  const connection = session.dataReader!;
  const health = new HealthStore(scope, connection, () => '00000000-0000-4000-8000-000000000101');
  await health.initialize();
  await health.sync();
  const home = new HomeStore(scope, connection, () => '00000000-0000-4000-8000-000000000102');
  await home.initialize();
  await home.sync();
  assert.equal(f.pushed.length, 2);
  // The server has both. The health entry stays listed, as acknowledged, until it is read back.
  assert.ok(health.getSnapshot().operations.every((op) => op.acknowledged));
  assert.deepEqual(home.getSnapshot().operations, []);
});

test('another account is still asked first, and going back keeps the changes and the line', async (t) => {
  const f = await phone(t, saved());
  const scope = f.storage.account(origin, 'user-a');
  await queueOffline(scope);
  const session = await f.open();
  f.server.user = 'user-b';
  const done = session.signInWithApple();
  for (let i = 0; i < 500 && !session.state.unsentSwitch; i++) await flush();
  assert.equal(session.state.unsentSwitch?.count, 2);
  session.answerAccountSwitch(false);
  await done;
  assert.equal(session.state.status, 'signedOut');
  assert.equal(session.state.ranOut, true);
  assert.deepEqual(f.wiped, []);
  assert.equal((await countUnsentChanges(scope, origin, 'user-a')).count, 2);
});
