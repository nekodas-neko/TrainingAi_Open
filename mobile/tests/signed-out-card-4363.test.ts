import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AccountSession, type AccountState, type AuthPlatform } from '../src/features/account/session.ts';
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
    status: 'signedOut', profile: null, hasSession: false, message: null, attemptStale: false, ranOut: false,
    ...state,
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

test('a sign-in that ran out says so, in place of the welcome and the new-here line (#5091)', async () => {
  await show({ ranOut: true });
  assert.ok(text().includes(
    'Your sign-in ran out. Sign in again to carry on. Anything not uploaded yet is still on this phone.'));
  assert.ok(!text().includes('in one place'));
  assert.ok(!text().includes(newHere));
  assert.deepEqual(buttons(), [google]);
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

// The states are the real controller's, drawn one after another on one mounted card.
function controller(saved: boolean, refused: boolean) {
  const disk = new Map<string, string>();
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  if (saved) {
    disk.set('fitnessai.session.v1', JSON.stringify(
      { origin: 'https://example.com', userId: null, accessToken: 'saved-token', expiresAt }));
  }
  const platform: AuthPlatform = {
    get: async (key) => disk.get(key) ?? null,
    set: async (key, value) => void disk.set(key, value),
    remove: async (key) => void disk.delete(key),
    random: async () => 'S'.repeat(43),
    challenge: async () => 'S'.repeat(43),
    open: async () => ({ type: 'cancel' }),
    dismiss() {},
    appleSignIn: async (_nonce, state) => ({ identityToken: 'proof', state }),
    fetch: (async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname;
      const reply = path.endsWith('/begin')
        ? { attemptId: '1aaad26d-22ef-4b26-98ba-d55d2d166f70', nonce: 'N'.repeat(43) }
        : path.endsWith('/complete')
          ? { ok: true, tokenType: 'Bearer', accessToken: 'new-token', expiresAt }
          : refused
            ? { error: 'Your account is awaiting approval.' }
            : { user: { id: 'u1', email: 'sam@example.com', name: 'Sam', timezone: null, isActive: true },
                signInProviders: ['apple'] };
      const status = refused && reply && 'error' in reply ? 403 : 200;
      return new Response(JSON.stringify(reply), { status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch,
  };
  return new AccountSession('https://example.com', platform);
}

async function follow(session: AccountSession, run: () => Promise<unknown>) {
  const states: AccountState[] = [];
  const stop = session.subscribe((state) => states.push(state));
  await run();
  stop();
  return states;
}

async function draw(states: AccountState[], key: string) {
  const drawn: { state: AccountState; signInCard: boolean }[] = [];
  for (const state of states) {
    Object.assign(account.state, state);
    const view = { connected: false, data: null, loading: false, refreshing: false, error: null, saved: false };
    await dom.act(async () => dom.root.render(dom.h(ResourceStatus, { key, state: view, refresh: () => {} })));
    drawn.push({ state, signInCard: text().includes('Sign in to TrainingAi') });
  }
  return drawn;
}

test('a refused account keeps its own card at launch and on every resume', async () => {
  Object.assign(account, { reason: null, appleAvailable: true });
  const session = controller(true, true);
  const launch = await follow(session, () => session.initialize(null));
  const resume = await follow(session, () => session.refresh());
  assert.ok(resume.some((s) => s.status === 'checking' && s.hasSession && !s.profile));
  for (const { state, signInCard } of await draw([...launch, ...resume], 'refused')) {
    assert.equal(signInCard, false, state.status);
  }
});

test('a fresh sign-in keeps the card until the account is read', async () => {
  const session = controller(false, false);
  const launch = await follow(session, () => session.initialize(null));
  const signIn = await follow(session, async () => await session.signInWithApple());
  assert.ok(signIn.some((s) => s.status === 'checking' && s.hasSession && !s.profile));
  const drawn = await draw([...launch, ...signIn], 'fresh');
  assert.equal(drawn.at(-1)!.state.profile?.id, 'u1');
  for (const { state, signInCard } of drawn) {
    assert.equal(signInCard, state.status !== 'signedIn', state.status);
  }
});
