// #4721: signing in as another account asks before it removes the first account's unsent changes.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { AccountSession, type AuthPlatform, type AccountConnection } from '../src/features/account/session.ts';
import { DEVICE_RECORD_KEY } from '../src/features/account/device-record.ts';
import { HealthStore } from '../src/features/health/data/HealthStore.ts';
import { HomeStore } from '../src/features/home/data/HomeStore.ts';
import { HrOutbox } from '../src/features/devices/strap/HrOutbox.ts';
import { ScaleOutbox } from '../src/features/devices/scale/ScaleOutbox.ts';
import { countUnsentChanges, unsentAcross } from '../src/features/settings/data/unsent-changes.ts';
import { ActivityStore } from '../src/features/activities/data/ActivityStore.ts';
import { NutritionStore } from '../src/features/nutrition/data/NutritionStore.ts';
import { HistoryOutbox } from '../src/features/workouts/data/HistoryOutbox.ts';
import { TrainingStore } from '../src/features/workouts/data/TrainingStore.ts';
import { WorkoutJournalStore } from '../src/features/workouts/logging/WorkoutJournalStore.ts';
import { exerciseId, loggingFixture, programId } from './logging-fixture.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { defaultTrialState, TRIALS_KEY } from '../src/features/trials/data/trial-state.ts';
import { TRIAL_IDS } from '../src/features/trials/registry.ts';

const origin = 'https://example.com';
const SESSION_KEY = 'fitnessai.session.v1';
const flush = () => new Promise((resolve) => setImmediate(resolve));
const json = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });

async function phone(t: TestContext) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const rows = () => db.connection.prepare('SELECT scope, key, value FROM local_values ORDER BY scope, key').all();
  return { db, storage, rows };
}

/** Five changes made with the features' own stores while the server cannot be reached. */
async function queueOffline(scope: ReturnType<Awaited<ReturnType<typeof createLocalStorage>>['account']>) {
  const offline = async () => {
    throw new Error('offline');
  };
  const connection = { origin, userId: 'user-a', timezone: null, get: offline, post: offline } as unknown as AccountConnection;
  let n = 0;
  const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const health = new HealthStore(scope, connection, id);
  await health.initialize();
  await health.logMetric('weightKg', 70, '2026-03-02');
  const home = new HomeStore(scope, connection, id);
  await home.initialize();
  await home.savePreferences({ useActiveKcal: true } as never);
  await home.chooseRestDay('2026-03-02', true);
  await new ScaleOutbox(scope, connection).append({
    rawHex: 'aa', weightKg: 70, impedanceOhmsA: 500, impedanceOhmsB: 480, measuredAt: '2026-03-02T07:00:00.000Z',
  });
  await new HrOutbox(scope, connection).append([{ at: 1_772_000_000_000, bpm: 100, rr: [] }]);
  await flush();
}

test('the count is what the old account has queued, and counting changes nothing on the phone', async (t) => {
  const p = await phone(t);
  const scope = p.storage.account(origin, 'user-a');
  await queueOffline(scope);
  assert.deepEqual(await p.storage.accounts(), [{ origin, accountId: 'user-a' }]);
  const before = p.rows();
  assert.equal((await countUnsentChanges(scope, origin, 'user-a')).count, 5);
  await flush();
  assert.deepEqual(p.rows(), before);
});

// A store that did not open would count nothing and its changes would go unmentioned, so each of the
// other six queues is checked on its own.
test('every other queue the sheet counts is counted for a signed-out account', async (t) => {
  const p = await phone(t);
  const f = loggingFixture('user-a');
  const scope = p.storage.account(f.connection.origin, 'user-a');
  const offline = async () => {
    throw new Error('offline');
  };
  const connection = { ...f.connection, post: offline, put: offline, patch: offline, delete: offline };
  const count = async () => (await countUnsentChanges(scope, connection.origin, 'user-a')).count;
  let last = 0;
  const added = async (label: string) => {
    await flush();
    const now = await count();
    assert.ok(now > last, `${label} is not counted`);
    last = now;
  };

  const history = new HistoryOutbox(scope, connection, f.uuid, () => {});
  await history.initialize();
  await history.enqueue('exercise_log_delete', '2026-03-02', { exerciseLogId: f.uuid() });
  await added('a history edit');

  const training = new TrainingStore(scope, connection, f.uuid, () => {});
  await training.saveInjury({ muscleName: 'chest', severity: 'mild', startedDate: '2026-03-02', notes: null });
  await added('an injury');

  const activities = new ActivityStore(scope, connection, f.uuid, () => {});
  await activities.initialize();
  await activities.completeRun('2026-03-02', { id: f.uuid(), status: 'completed' });
  await added('an activity');

  const nutrition = new NutritionStore(scope, connection, f.uuid, () => {}, Date.now, 0);
  await nutrition.initialize();
  await nutrition.enqueue([
    { domain: 'day_checkins', date: '2026-03-02', payload: { phase: 'evening', soreMuscles: [], journal: 'a' } },
  ]);
  await added('a nutrition change');

  const journal = new WorkoutJournalStore(scope, f.connection, f.uuid);
  await journal.initialize();
  await journal.sync();
  const workout = (await journal.start(f.session, programId))!;
  await journal.beginExercises(workout);
  const set = journal.getSnapshot().data.workouts[0].exercises[0].sets[0];
  f.connection.post = offline;
  await journal.startSet(workout, exerciseId, set.id);
  await journal.recordSet(workout, exerciseId, set.id);
  await journal.finish(workout);
  await added('a workout');

  await scope.set(
    'apple-health-import.v1',
    JSON.stringify({
      origin: connection.origin, userId: 'user-a', enabled: true, from: '2026-03-01T00:00:00.000Z',
      anchors: {}, queue: [], completed: null, skipped: 0, needsRebuild: true,
    }),
  );
  await added('a health import');
});

test('an account with nothing queued counts zero', async (t) => {
  const p = await phone(t);
  assert.equal((await countUnsentChanges(p.storage.account(origin, 'user-a'), origin, 'user-a')).count, 0);
});

test('a phone whose storage cannot be read does not count zero', async () => {
  const broken = async () => {
    throw new Error('database is busy');
  };
  await assert.rejects(
    countUnsentChanges({ get: broken, set: broken, remove: broken }, origin, 'user-a'),
    /database is busy/,
  );
});

/** A phone last used by user-a, signed out, on which user-b now signs in with Apple. */
const unsentOf = (count: number, phoneOnly: string[] = []) => ({ count, phoneOnly });

function signingInAsB(t: TestContext, unsent: number | (() => Promise<{ count: number; phoneOnly: string[] }>)) {
  const record = JSON.stringify({ origin, userId: 'user-a', epoch: 0 });
  const values = new Map<string, string>([[DEVICE_RECORD_KEY, record]]);
  const calls: string[] = [];
  const platform: AuthPlatform = {
    get: async (k) => values.get(k) ?? null,
    set: async (k, v) => void values.set(k, v),
    remove: async (k) => void values.delete(k),
    random: async () => 'S'.repeat(43),
    challenge: async () => 'S'.repeat(43),
    open: async () => ({ type: 'cancel' }),
    appleSignIn: async (_nonce, state) => ({ identityToken: 'made-up', state }),
    revokeSession: async () => void calls.push('revoke'),
    wipeAccountData: async (_o, userId) => void calls.push(`wipe:${userId}`),
    unsentAccountChanges: typeof unsent === 'function' ? unsent : async () => unsentOf(unsent),
    dismiss() {},
  };
  t.mock.method(globalThis, 'fetch', async (input: URL) => {
    const path = new URL(String(input)).pathname;
    if (path === '/api/auth/apple/begin')
      return json({ attemptId: '1aaad26d-22ef-4b26-98ba-d55d2d166f70', nonce: 'n'.repeat(43) });
    if (path === '/api/auth/apple/complete')
      return json({ ok: true, tokenType: 'Bearer', accessToken: 'b-session', expiresAt: Math.floor(Date.now() / 1000) + 3600 });
    if (path === '/api/account/data-epoch') return json({ epoch: 0 });
    return json({
      user: { id: 'user-b', email: 'b@example.com', name: 'Bo', timezone: null, isActive: true },
      signInProviders: ['apple'],
    });
  });
  const session = new AccountSession(origin, platform);
  const asked = async () => {
    for (let i = 0; i < 200 && !session.state.unsentSwitch; i++) await flush();
  };
  return { session, values, calls, record, asked, platform };
}

test('with unsent changes nothing is wiped until the person answers', async (t) => {
  const f = signingInAsB(t, 4);
  await f.session.initialize(null);
  const done = f.session.signInWithApple();
  await f.asked();
  assert.deepEqual(f.session.state.unsentSwitch, unsentOf(4));
  assert.equal(f.session.state.status, 'checking');
  assert.equal(f.session.dataReader, null, 'no store may open while the question waits');
  assert.equal(JSON.parse(f.values.get(SESSION_KEY)!).userId, null);
  assert.deepEqual(f.calls, []);
  assert.equal(f.values.get(DEVICE_RECORD_KEY), f.record);
  f.session.answerAccountSwitch(true);
  await done;
  assert.deepEqual(f.calls, ['wipe:null']);
  assert.equal(f.session.state.status, 'signedIn');
  assert.equal(f.session.state.unsentSwitch, null);
  assert.equal(JSON.parse(f.values.get(DEVICE_RECORD_KEY)!).userId, 'user-b');
});

test('Go back leaves the phone signed out with the old data and record intact', async (t) => {
  const f = signingInAsB(t, 1);
  await f.session.initialize(null);
  const done = f.session.signInWithApple();
  await f.asked();
  f.session.answerAccountSwitch(false);
  await done;
  assert.equal(f.session.state.status, 'signedOut');
  assert.equal(f.session.state.hasSession, false);
  assert.equal(f.values.has(SESSION_KEY), false);
  assert.equal(f.values.get(DEVICE_RECORD_KEY), f.record);
  assert.deepEqual(f.calls, ['revoke']);
});

test('signing out while the question is open answers it without a wipe', async (t) => {
  const f = signingInAsB(t, 2);
  await f.session.initialize(null);
  const done = f.session.signInWithApple();
  await f.asked();
  await f.session.signOut();
  await done;
  assert.equal(f.session.state.status, 'signedOut');
  assert.equal(f.session.state.unsentSwitch, null);
  assert.equal(f.values.get(DEVICE_RECORD_KEY), f.record);
  assert.deepEqual(f.calls, ['revoke']);
});

test('an app closed while the question is open asks again at the next launch', async (t) => {
  const f = signingInAsB(t, 3);
  await f.session.initialize(null);
  void f.session.signInWithApple();
  await f.asked();
  const next = new AccountSession(origin, f.platform);
  void next.initialize(null);
  for (let i = 0; i < 200 && !next.state.unsentSwitch; i++) await flush();
  assert.deepEqual(next.state.unsentSwitch, unsentOf(3));
  assert.equal(next.dataReader, null);
  assert.deepEqual(f.calls, []);
});

test('with nothing unsent the switch is as before', async (t) => {
  const f = signingInAsB(t, 0);
  await f.session.initialize(null);
  await f.session.signInWithApple();
  assert.deepEqual(f.calls, ['wipe:null']);
  assert.equal(f.session.state.status, 'signedIn');
});

test('a count that fails wipes nothing', async (t) => {
  const f = signingInAsB(t, async () => {
    throw new Error('database is busy');
  });
  await f.session.initialize(null);
  await f.session.signInWithApple();
  assert.deepEqual(f.calls, []);
  assert.equal(f.values.get(DEVICE_RECORD_KEY), f.record);
  assert.equal(f.session.dataReader, null);
});

test('a phone with no record asks about the other accounts only, then removes only theirs', async (t) => {
  const f = signingInAsB(t, 0);
  f.values.delete(DEVICE_RECORD_KEY);
  const asked: (string | null)[] = [];
  f.platform.holdsOtherAccountData = async () => true;
  f.platform.wipeOtherAccountData = async (_o, keep) => void f.calls.push(`wipeOthers:${keep}`);
  f.platform.unsentAccountChanges = async (_o, keep) => (asked.push(keep), unsentOf(2));
  await f.session.initialize(null);
  const done = f.session.signInWithApple();
  await f.asked();
  assert.deepEqual(asked, ['user-b']);
  assert.deepEqual(f.calls, []);
  f.session.answerAccountSwitch(true);
  await done;
  assert.deepEqual(f.calls, ['wipeOthers:user-b']);
});

// #4971: what only the phone holds is destroyed by the same wipe, so it is asked about too.
const SETS = 'Unfinished workout: 1 set on this phone only until you finish it.';
const NOTES = 'Trials notes on this phone only: 2.';

test('the sets of an unfinished workout and the Trials notes are named, and nothing is written', async (t) => {
  const p = await phone(t);
  const f = loggingFixture('user-a');
  const scope = p.storage.account(f.connection.origin, 'user-a');
  const journal = new WorkoutJournalStore(scope, f.connection, f.uuid);
  await journal.initialize();
  await journal.sync();
  const workout = (await journal.start(f.session, programId))!;
  await journal.beginExercises(workout);
  const set = journal.getSnapshot().data.workouts[0].exercises[0].sets[0];
  await journal.startSet(workout, exerciseId, set.id);
  await journal.recordSet(workout, exerciseId, set.id);
  await flush();
  const trials = defaultTrialState();
  const [first, second] = TRIAL_IDS;
  trials[first].note = 'made-up note';
  trials[second].note = 'another';
  await scope.set(TRIALS_KEY, JSON.stringify(trials));
  const before = p.rows();
  const found = unsentAcross([await countUnsentChanges(scope, f.connection.origin, 'user-a')]);
  await flush();
  assert.deepEqual(found.phoneOnly, [SETS, NOTES]);
  assert.deepEqual(p.rows(), before);
});

test('phone-only things that cannot be read are named rather than removed unasked', async (t) => {
  const p = await phone(t);
  const scope = p.storage.account(origin, 'user-a');
  await scope.set(TRIALS_KEY, '{not json');
  await scope.set('workout-journal.v1', '{not json');
  const found = unsentAcross([await countUnsentChanges(scope, origin, 'user-a')]);
  assert.deepEqual(found, {
    count: 0,
    phoneOnly: ['A saved workout on this phone could not be read.', 'Trials notes on this phone could not be read.'],
  });
});

test('with only phone-only things the switch still asks, at a cold start too, and Go back removes nothing', async (t) => {
  const f = signingInAsB(t, async () => unsentOf(0, [NOTES]));
  await f.session.initialize(null);
  void f.session.signInWithApple();
  await f.asked();
  assert.deepEqual(f.session.state.unsentSwitch, unsentOf(0, [NOTES]));
  assert.deepEqual(f.calls, []);
  const next = new AccountSession(origin, f.platform);
  const done = next.initialize(null);
  for (let i = 0; i < 200 && !next.state.unsentSwitch; i++) await flush();
  assert.deepEqual(next.state.unsentSwitch, unsentOf(0, [NOTES]));
  assert.deepEqual(f.calls, []);
  next.answerAccountSwitch(false);
  await done;
  assert.equal(next.state.status, 'signedOut');
  assert.equal(f.values.get(DEVICE_RECORD_KEY), f.record);
  assert.deepEqual(f.calls, ['revoke']);
});
