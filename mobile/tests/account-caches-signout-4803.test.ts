import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AccountSession, type AuthPlatform } from '../src/features/account/session.ts';
import { clearAccountCaches, registerAccountCache } from '../src/core/account-caches.ts';
import {
  heldExperiment,
  holdExperiment,
} from '../src/features/trials/data/experiment.ts';
import { heldSexAnswer, holdSexAnswer } from '../src/features/trials/data/strength-trial.ts';
import {
  heldTrialState,
  holdTrialState,
  trialsAccountKey,
} from '../src/features/trials/data/trial-state.ts';

const origin = 'https://example.com';
const key = trialsAccountKey(origin, 'user-one');

function signedIn() {
  const storage = new Map<string, string>([
    [
      'fitnessai.session.v1',
      JSON.stringify({
        origin,
        userId: 'user-one',
        accessToken: 'live',
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      }),
    ],
  ]);
  const platform: AuthPlatform = {
    get: async (k) => storage.get(k) ?? null,
    set: async (k, v) => void storage.set(k, v),
    remove: async (k) => void storage.delete(k),
    random: async () => 'S'.repeat(43),
    challenge: async () => 'S'.repeat(43),
    open: async () => ({ type: 'cancel' }),
    dismiss() {},
    clearAccountData() {},
  };
  return new AccountSession(origin, platform);
}

test('signing out empties the held Trial caches', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 200 }));
  holdExperiment(key, null);
  holdSexAnswer(key, null);
  holdTrialState(key, {} as never);
  assert.notEqual(heldExperiment(key), undefined);
  assert.notEqual(heldSexAnswer(key), undefined);
  assert.notEqual(heldTrialState(key), null);
  await signedIn().signOut();
  assert.equal(heldExperiment(key), undefined);
  assert.equal(heldSexAnswer(key), undefined);
  assert.equal(heldTrialState(key), null);
});

test('a cache that throws does not stop the rest being cleared', () => {
  let cleared = false;
  registerAccountCache(() => {
    throw new Error('boom');
  });
  registerAccountCache(() => {
    cleared = true;
  });
  clearAccountCaches();
  assert.equal(cleared, true);
});

test('every held Trial cache registers its clear', () => {
  const data = (name: string) =>
    readFileSync(new URL(`../src/features/trials/data/${name}`, import.meta.url), 'utf8');
  for (const [file, clear] of [
    ['useTrialStored.ts', 'clearHeldTrialStored'],
    ['experiment.ts', 'clearHeldExperiments'],
    ['useFriendReactions.ts', 'clearHeldReactionsSeen'],
    ['trial-state.ts', 'clearHeldTrialState'],
    ['strength-trial.ts', 'clearHeldSexAnswers'],
    ['useSleepNeed.ts', 'clearHeldSleepNeed'],
  ] as const) {
    assert.match(data(file), new RegExp(`export const ${clear} = registerAccountCache\\(`), file);
  }
});
