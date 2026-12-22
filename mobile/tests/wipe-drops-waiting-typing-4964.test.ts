import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountWipeCount, noteAccountWipe } from '../src/core/account-caches.ts';
import { DEVICE_RECORD_KEY } from '../src/features/account/device-record.ts';
import { AccountSession } from '../src/features/account/session.ts';
import type { AuthPlatform } from '../src/features/account/session.ts';
import { createNoteSaver, NOTE_SAVE_DELAY_MS } from '../src/features/trials/data/note-saver.ts';

// #4964: a note still inside its debounce when an admin reset wipes the account must not be written
// back into it. An ordinary sign-out keeps the account's data, so there the note is still saved.
test('a wipe while a note waits drops it, on flush and on the timer', async () => {
  const written: string[] = [];
  const saver = createNoteSaver((text) => written.push(text), 30);
  saver.type('made-up note');
  noteAccountWipe();
  saver.flush();
  assert.deepEqual(written, [], 'the unmount flush after the wipe writes nothing');
  assert.equal(saver.waiting, false);
  saver.type('another');
  noteAccountWipe();
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.deepEqual(written, [], 'the timer firing after the wipe writes nothing');
});

test('a wipe before the text was typed does not drop it; sign-out without a wipe still saves it', () => {
  const written: string[] = [];
  const saver = createNoteSaver((text) => written.push(text), 60_000);
  noteAccountWipe();
  saver.type('typed after the wipe');
  saver.flush();
  saver.type('typed before an ordinary sign-out');
  saver.flush();
  assert.deepEqual(written, ['typed after the wipe', 'typed before an ordinary sign-out']);
  assert.ok(NOTE_SAVE_DELAY_MS > 0);
});

const origin = 'https://example.com';
const now = () => Math.floor(Date.now() / 1000);
const json = (value: unknown) =>
  new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
function session(deviceEpoch: number, serverEpoch: number) {
  const storage = new Map<string, string>([
    ['fitnessai.session.v1', JSON.stringify({ origin, accessToken: 'tok', expiresAt: now() + 86_000, userId: 'u1' })],
    [DEVICE_RECORD_KEY, JSON.stringify({ origin, userId: 'u1', epoch: deviceEpoch })],
  ]);
  const platform = {
    fetch: (async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname;
      if (path === '/api/user/profile') return json({ user: { id: 'u1', email: 'me@example.com', name: 'Sam', timezone: null, isActive: true }, signInProviders: ['google'] });
      if (path === '/api/account/data-epoch') return json({ epoch: serverEpoch });
      return json({ ok: true });
    }) as typeof fetch,
    get: async (k: string) => storage.get(k) ?? null,
    set: async (k: string, v: string) => void storage.set(k, v),
    remove: async (k: string) => void storage.delete(k),
    random: async () => 'S'.repeat(43),
    challenge: async () => 'S'.repeat(43),
    open: async () => ({ type: 'cancel' }),
    dismiss() {},
    wipeAccountData: async () => {},
  } as unknown as AuthPlatform;
  return new AccountSession(origin, platform);
}

test('settling a phone behind an admin reset bumps the wipe count; a plain resume and sign-out do not', async () => {
  const before = accountWipeCount();
  const resumed = session(900, 900);
  await resumed.initialize(null);
  assert.equal(resumed.state.status, 'signedIn');
  await resumed.signOut('Your session ended. Sign in again.');
  assert.equal(accountWipeCount(), before, 'no wipe, no bump');
  const reset = session(100, 900);
  await reset.initialize(null);
  assert.equal(reset.state.status, 'signedOut');
  assert.equal(accountWipeCount(), before + 1);
});
