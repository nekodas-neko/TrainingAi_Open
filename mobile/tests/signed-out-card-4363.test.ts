import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4363 choice 1A, rendered: the sign-in buttons on the card itself while signed out.
const card = here('../../src/features/account/components/SignIn.tsx');
const status = here('../../src/features/workouts/components/ResourceStatus.tsx');
const stubs = here('./sign-in-card-stubs-4363.ts');
const dom = await loadDom([
  { from: card, to: stubs, specifiers: ['../../../shared/ui', '../AccountProvider'] },
  { from: status, to: stubs, specifiers: ['../../../shared/ui', '../../account/OpenAccount'] },
  { from: status, to: here('./sign-in-card-real-4363.ts'), specifiers: ['../../account/components/SignIn'] },
]);
const { ResourceStatus } = await import(status);
const { account, calls } = await import('./fixtures/sign-in-card-stubs-4363.ts');
const text = () => document.getElementById('root')!.textContent ?? '';
const buttons = () => [...document.querySelectorAll('button')].map((b) => b.textContent);
const newHere = 'New here? Your account is checked by the owner before it opens.';
const google = 'Sign in with Google or email';

async function show(state: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  Object.assign(account, { reason: null, appleAvailable: false, ...extra });
  Object.assign(account.state, {
    status: 'signedOut', profile: null, hasSession: false, message: null, attemptStale: false, ...state,
  });
  const view = { connected: false, data: null, loading: false, refreshing: false, error: null, saved: false };
  await dom.act(async () =>
    dom.root.render(dom.h(ResourceStatus, { key: Math.random(), state: view, refresh: () => {} })));
}

test('signed out: the card signs in itself', async () => {
  await show();
  assert.ok(text().includes('Sign in to TrainingAi'));
  assert.ok(text().includes(
    'Your training, health and nutrition in one place. Signing in opens your browser for a moment.'));
  assert.ok(text().includes(newHere));
  assert.ok(!text().includes('Connect your account'));
  assert.deepEqual(buttons(), [google]);
  await dom.click(google);
  assert.deepEqual(calls.splice(0), ['signIn']);
});

test('Apple is offered below, only where the account says so', async () => {
  await show({}, { appleAvailable: true });
  assert.deepEqual(buttons(), [google, 'Apple']);
});

test('signing in, a stale attempt, an error and no account service', async () => {
  await show({ status: 'signingIn' });
  assert.ok(text().includes('Signing in…'));
  assert.deepEqual(buttons(), ['Cancel sign-in']);
  assert.ok(!text().includes(newHere));
  await show({ status: 'signingIn', attemptStale: true }, { appleAvailable: true });
  assert.deepEqual(buttons(), [google, 'Cancel sign-in']);
  await show({ message: 'Sign-in was cancelled.' });
  assert.ok(text().includes('Sign-in was cancelled.'));
  await show({ status: 'storageError' });
  await dom.click('Retry clearing sign-in');
  assert.deepEqual(calls.splice(0), ['signOut']);
  await show({}, { reason: 'Account sign-in is available in the native app.' });
  assert.ok(text().includes('Account sign-in is available in the native app.'));
  assert.deepEqual(buttons(), []);
});

test('other states with no data keep the card the screen had', async () => {
  for (const state of [{ status: 'loading' }, { status: 'signedIn', hasSession: true },
    { status: 'checking', profile: { email: 'sam@example.com' } }]) {
    await show(state);
    assert.ok(text().includes('Connect your account'), JSON.stringify(state));
    assert.ok(!text().includes('Sign in to TrainingAi'));
  }
});

test('every tab that showed the connect card draws the shared one', () => {
  for (const file of ['home/screens/HomeScreen', 'health/screens/HealthScreen', 'nutrition/screens/NutritionScreen',
    'workouts/screens/WorkoutScreen', 'workouts/screens/SessionScreen', 'workouts/screens/WorkoutLogScreen',
    'workouts/components/ResourceStatus', 'activities/screens/CardioScreen', 'activities/screens/RunningScreen',
    'social/components/FriendsPanel', 'trials/screens/TrialsScreen', 'settings/screens/YearReviewScreen']) {
    assert.match(readFileSync(new URL(`../src/features/${file}.tsx`, import.meta.url), 'utf8'), /<SignInCard\b/, file);
  }
});
