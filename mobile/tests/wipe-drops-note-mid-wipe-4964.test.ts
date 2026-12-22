import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LocalStorage } from '../src/core/storage/LocalStorage.ts';
import { migrateDatabase } from '../src/core/storage/migrations.ts';
import { DEVICE_RECORD_KEY } from '../src/features/account/device-record.ts';
import { AccountSession, type AuthPlatform } from '../src/features/account/session.ts';
import { createNoteSaver } from '../src/features/trials/data/note-saver.ts';
import { sqliteFixture } from './storage-fixture.ts';

// #4964: the note's timer fires while the admin-reset wipe is still running, after the DELETE is
// queued and before the settle returns. Real session, real storage, real timers.
const origin = 'https://example.com';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (value: unknown) =>
  new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });

test('a note whose timer fires during the wipe does not land in the wiped account', async () => {
  const { database, connection } = sqliteFixture();
  await migrateDatabase(database);
  const local = new LocalStorage(database);
  const scope = local.account(origin, 'u1');
  const now = Math.floor(Date.now() / 1000);
  const secure = new Map<string, string>([
    ['fitnessai.session.v1', JSON.stringify({ origin, accessToken: 'tok', expiresAt: now + 86_000, userId: 'u1' })],
    [DEVICE_RECORD_KEY, JSON.stringify({ origin, userId: 'u1', epoch: 100 })],
  ]);
  let fired = false;
  const platform = {
    fetch: (async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/user/profile')
        return json({ user: { id: 'u1', email: 'me@example.com', name: 'Sam', timezone: null, isActive: true }, signInProviders: ['google'] });
      if (path === '/api/account/data-epoch') {
        // Typed as the epoch check answers, so the 40 ms timer always lands in the 150 ms after the
        // DELETE, however slow the runner is before it.
        saver.type('made-up note typed just before the reset');
        return json({ epoch: 900 });
      }
      return json({ ok: true });
    }) as typeof fetch,
    get: async (k: string) => secure.get(k) ?? null,
    set: async (k: string, v: string) => void secure.set(k, v),
    remove: async (k: string) => void secure.delete(k),
    random: async () => 'S'.repeat(43),
    challenge: async () => 'S'.repeat(43),
    open: async () => ({ type: 'cancel' }),
    dismiss() {},
    // As platform.native.ts: the DELETE, then the map tiles and widget (here a real wait).
    wipeAccountData: async (o: string, u: string | null) => {
      await (u === null ? local.clearAllAccounts() : local.clearAccount(o, u));
      await wait(150);
    },
  } as unknown as AuthPlatform;
  const saver = createNoteSaver((text) => {
    fired = true;
    void scope.set('trial-note', text);
  }, 40);
  const session = new AccountSession(origin, platform);
  await session.initialize(null);
  assert.equal(session.state.status, 'signedOut');
  saver.flush(); // the unmount flush after sign-out
  await wait(20);
  assert.equal(saver.waiting, false);
  assert.equal(fired, false, 'the timer inside the wipe saves nothing');
  const rows = connection.prepare('SELECT key FROM local_values WHERE key = ?').all('trial-note');
  assert.equal(rows.length, 0, 'the wiped account holds no note');
});
