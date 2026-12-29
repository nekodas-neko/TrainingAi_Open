// #5263: a phone whose date is set wrong says so, keeps its sign-in and does not spend its refresh
// token; putting the date right carries on. Only `Date` is mocked. Made-up accounts and values.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApiClient } from '../src/features/account/api/client.ts';
import { AccountSession, type AuthPlatform } from '../src/features/account/session.ts';

const origin = 'https://example.com';
const KEY = 'fitnessai.session.v1';
const MESSAGE = "Check this phone's date and time, then retry.";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const REAL = Date.parse('2026-03-02T12:00:00Z');
const profile = { id: 'user-1', email: 'a@example.com', name: 'Ash', timezone: null, isActive: true };
const refreshToken = (n: number) => `${String(n).padStart(4, '0')}${'r'.repeat(39)}`;
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });

type Options = {
  /** How far ahead of the server the phone's clock is. */
  ahead: number;
  /** Seconds of life the saved access token had left, by the server's clock. */
  accessLeft?: number;
  /** A session from before refresh tokens. */
  legacy?: boolean;
  signedOut?: boolean;
};

function phone(t: TestContext, { ahead, accessLeft = -60, legacy, signedOut }: Options) {
  t.mock.timers.enable({ apis: ['Date'], now: REAL + ahead });
  const world = {
    server: REAL,
    offline: false,
    refreshes: 0,
    pushed: [] as unknown[],
    version: (): Response | Promise<Response> =>
      json({ version: '1.0.0' }, 200, { date: new Date(world.server).toUTCString() }),
  };
  const seconds = () => Math.floor(world.server / 1000);
  const storage = new Map<string, string>();
  if (!signedOut) {
    storage.set(
      KEY,
      JSON.stringify({
        origin,
        userId: profile.id,
        accessToken: 'access-0',
        expiresAt: seconds() + accessLeft,
        ...(legacy ? {} : { refreshToken: refreshToken(0), refreshExpiresAt: seconds() + 30 * 86_400 }),
      }),
    );
  }
  const saved = storage.get(KEY);
  const revoked: string[] = [];
  const valid = new Set<string>(accessLeft > 0 ? ['access-0'] : []);
  const pair = () => ({
    ok: true,
    tokenType: 'Bearer',
    accessToken: `access-${world.refreshes}`,
    expiresAt: seconds() + 86_400,
    refreshToken: refreshToken(world.refreshes),
    refreshExpiresAt: seconds() + 30 * 86_400,
  });
  const platform: AuthPlatform = {
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (world.offline) throw new TypeError('Network request failed');
      if (path === '/api/version') return world.version();
      if (path === '/api/auth/native-session/refresh') {
        world.refreshes += 1;
        valid.add(`access-${world.refreshes}`);
        return json(pair());
      }
      if (path === '/api/auth/exchange-mobile-token') return json(pair());
      if (path === '/api/auth/apple/begin')
        return json({ attemptId: '1aaad26d-22ef-4b26-98ba-d55d2d166f70', nonce: 'n'.repeat(43) });
      if (path === '/api/auth/apple/complete') {
        valid.add('access-apple');
        return json({ ...pair(), accessToken: 'access-apple', refreshToken: refreshToken(99) });
      }
      const bearer = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '');
      if (path === '/api/account/data-epoch') return json({ epoch: 0 });
      if (!bearer || !valid.has(bearer)) return json({ error: 'Unauthorized' }, 401);
      if (path === '/api/sync/push') {
        world.pushed.push(JSON.parse(String(init!.body)));
        return json({ processed: 1, errors: [] });
      }
      return json({ user: profile, signInProviders: ['apple'] });
    }) as typeof fetch,
    get: async (key) => storage.get(key) ?? null,
    set: async (key, value) => void storage.set(key, value),
    remove: async (key) => void storage.delete(key),
    random: async () => 'S'.repeat(43),
    challenge: async () => 'S'.repeat(43),
    open: async () => ({ type: 'cancel' }),
    appleSignIn: async (_nonce, state) => ({ identityToken: 'made-up', state }),
    revokeSession: async (_origin, accessToken) => void revoked.push(accessToken),
    dismiss() {},
  };
  const session = new AccountSession(origin, platform);
  /** The person puts the date right. */
  const fix = () => t.mock.timers.setTime(world.server);
  return { session, storage, saved, revoked, world, fix };
}

/** The wrong clock says so, spends nothing, loses nothing, and carries on once it is right. */
async function heldThenResumed(f: ReturnType<typeof phone>) {
  await f.session.initialize(null);
  assert.equal(f.session.state.status, 'signedIn');
  assert.equal(f.session.state.message, MESSAGE);
  assert.equal(f.session.state.hasSession, true);
  assert.equal(f.world.refreshes, 0);
  assert.equal(f.storage.get(KEY), f.saved);
  assert.deepEqual(f.revoked, []);

  // Retrying with the date still wrong changes nothing either.
  await f.session.refresh();
  assert.equal(f.session.state.message, MESSAGE);
  assert.equal(f.world.refreshes, 0);

  f.fix();
  await f.session.refresh();
  assert.equal(f.session.state.status, 'signedIn');
  assert.equal(f.session.state.message, null);
  assert.equal(f.session.state.profile?.id, profile.id);
}

test('a clock a day ahead', async (t) => {
  await heldThenResumed(phone(t, { ahead: 26 * HOUR, accessLeft: 3600 }));
});

test('a clock so far ahead that both tokens look expired at launch', async (t) => {
  await heldThenResumed(phone(t, { ahead: 90 * DAY }));
});

test('a session with no refresh token is kept too', async (t) => {
  const f = phone(t, { ahead: 10 * DAY, accessLeft: 3600, legacy: true });
  await heldThenResumed(f);
  assert.equal(f.world.refreshes, 0);
});

test('a change waiting to upload is held, then goes up', async (t) => {
  const f = phone(t, { ahead: 0, accessLeft: 3600 });
  await f.session.initialize(null);
  const reader = f.session.dataReader!;
  // The date is changed while the app is open.
  t.mock.timers.setTime(REAL + 2 * DAY);
  const change = { mutations: [{ id: 'made-up' }] };
  await assert.rejects(reader.post('/api/sync/push', change), { message: MESSAGE });
  assert.deepEqual(f.world.pushed, []);
  assert.equal(f.world.refreshes, 0);
  assert.equal(f.session.state.hasSession, true);

  f.fix();
  await reader.post('/api/sync/push', change);
  assert.deepEqual(f.world.pushed, [change]);
});

const at = (offset: number, headers: Record<string, string> = {}) =>
  json({ version: '1.0.0' }, 200, { date: new Date(REAL + offset).toUTCString(), ...headers });

/** A phone this far out renews as it always did. */
const renews: [string, number, number][] = [
  ['12 hours 2 minutes ahead', 12 * HOUR + 2 * 60_000, 3600],
  ['13 hours ahead', 13 * HOUR, 3600],
  ['23 hours ahead', 23 * HOUR, 3600],
  ['13 hours behind', -13 * HOUR, -60],
  ['2 days behind', -2 * DAY, -60],
  ['90 days behind', -90 * DAY, -60],
];

for (const [name, ahead, accessLeft] of renews) {
  test(`a clock ${name} still renews`, async (t) => {
    const f = phone(t, { ahead, accessLeft });
    await f.session.initialize(null);
    assert.equal(f.world.refreshes, 1);
    assert.equal(f.session.state.status, 'signedIn');
    assert.equal(f.session.state.message, null);
  });
}

test('a clock just over the renewal limit ahead is held', async (t) => {
  await heldThenResumed(phone(t, { ahead: DAY - 4 * 60_000, accessLeft: 3600 }));
});

test('signed out, or signed in again, while the clock was being checked: nothing is renewed', async (t) => {
  for (const again of [false, true]) {
    await t.test(again ? 'signed in again' : 'signed out', async (t) => {
      const f = phone(t, { ahead: 0 });
      const version = f.world.version;
      let asked!: () => void;
      let answer!: () => void;
      const probing = new Promise<void>((resolve) => (asked = resolve));
      const gate = new Promise<void>((resolve) => (answer = resolve));
      f.world.version = async () => {
        asked();
        await gate;
        return version();
      };
      const launch = f.session.initialize(null);
      await probing;
      await f.session.signOut();
      if (again) await f.session.signInWithApple();
      answer();
      await launch;
      assert.equal(f.world.refreshes, 0);
      assert.equal(f.session.state.status, again ? 'signedIn' : 'signedOut');
    });
  }
});

test('the clock check is signed out, and only a good answer of ours counts', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: REAL + 2 * DAY });
  let status = 200;
  const sent: Headers[] = [];
  const api = createApiClient(origin, async () => 'made-up-token', (async (_input, init) => {
    sent.push(new Headers(init?.headers));
    return json({ version: '1.0.0' }, status, { date: new Date(REAL).toUTCString() });
  }) as typeof fetch);
  assert.equal(await api.clockIsWrong(), true);
  status = 502;
  assert.equal(await api.clockIsWrong(), false);
  assert.equal(sent.length, 2);
  assert.ok(sent.every((headers) => !headers.has('authorization')));
});

/** Everything here renews as before and shows no message. */
const harmless: [string, number, ((t: TestContext) => Response) | null][] = [
  ['ordinary drift', 5 * 60_000, null],
  ['eleven hours ahead', 11 * HOUR, null],
  ['eleven hours behind', -11 * HOUR, null],
  ['no Date header', 0, () => json({ version: '1.0.0' })],
  ['an unreadable Date header', 0, () => json({ version: '1.0.0' }, 200, { date: '0' })],
  ['a reply a cache held', 0, () => at(-3 * DAY, { age: '259200' })],
  ['a sign-in page from a Wi-Fi portal', 0, () =>
    new Response('<html></html>', { headers: { 'content-type': 'text/html', date: new Date(REAL - 3 * DAY).toUTCString() } })],
  ['a proxy error with its own date', 0, () => json({ error: 'bad gateway' }, 502, { date: new Date(REAL - 3 * DAY).toUTCString() })],
  ['a phone that slept on the reply', 0, (t) => {
    t.mock.timers.setTime(REAL + 13 * HOUR);
    return at(0);
  }],
  ['a clock set back while the reply was on its way', 0, (t) => {
    t.mock.timers.setTime(REAL - 2 * DAY);
    return at(0);
  }],
];

for (const [name, ahead, reply] of harmless) {
  test(`${name} is not a wrong clock`, async (t) => {
    const f = phone(t, { ahead, accessLeft: -12 * 3600 });
    if (reply) f.world.version = () => reply(t);
    await f.session.initialize(null);
    assert.notEqual(f.session.state.message, MESSAGE);
    assert.equal(f.world.refreshes, 1);
    assert.equal(f.session.state.status, 'signedIn');
  });
}

test('offline is still said to be the connection', async (t) => {
  const f = phone(t, { ahead: 0 });
  f.world.offline = true;
  await f.session.initialize(null);
  assert.match(f.session.state.message ?? '', /Check the connection/);
  assert.equal(f.storage.get(KEY), f.saved);
});

test('signing in with the clock ahead names the clock', async (t) => {
  await t.test('Apple', async (t) => {
    const f = phone(t, { ahead: 2 * DAY, signedOut: true });
    await f.session.initialize(null);
    await f.session.signInWithApple();
    assert.equal(f.session.state.status, 'signedOut');
    assert.equal(f.session.state.message, MESSAGE);
  });
  await t.test('Google or email', async (t) => {
    const f = phone(t, { ahead: 2 * DAY, signedOut: true });
    await f.session.initialize(null);
    f.storage.set(
      'fitnessai.pending.v1',
      JSON.stringify({ origin, verifier: 'V'.repeat(43), state: 'S'.repeat(43), createdAt: Date.now() }),
    );
    const back = `com.fitnessai.training:/auth/callback?state=${'S'.repeat(43)}&token=1aaad26d-22ef-4b26-98ba-d55d2d166f70`;
    await f.session.initialize(back);
    assert.equal(f.session.state.status, 'signedOut');
    assert.equal(f.session.state.message, MESSAGE);
  });
});
