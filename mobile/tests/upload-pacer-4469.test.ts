// #4469 item 3: while the upload route refuses or fails, the queues' own retries wait for one shared
// pacer instead of each asking again every minute. Real stores, one counting connection, a fake
// clock; made-up values throughout. The queues' own timer is driven the way the providers wire it:
// a 60 s interval and the resume listener, both through `pacedSync`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, mock, test } from 'node:test';
import { ApiError, createApiClient } from '../src/features/account/api/client.ts';
import { AccountSession } from '../src/features/account/session.ts';
import type { AuthPlatform } from '../src/features/account/session.ts';
import { Connectivity } from '../src/core/sync/Connectivity.ts';
import {
  PACER_FIRST_WAIT_MS,
  PACER_MAX_WAIT_MS,
  UploadPacer,
  pacedPush,
  pacedSync,
  uploadPacer,
} from '../src/core/sync/UploadPacer.ts';
import { STORE_NAMES, world, type World } from './upload-world-4469.ts';

const START = Date.parse('2026-10-10T02:00:00Z');
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
};
afterEach(() => mock.timers.reset());

function clock() {
  mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: START });
}
// A pacer on the fake clock, and a connectivity of its own that returns at once.
function rig() {
  const network = new Connectivity(() => Date.now(), 0);
  const pacer = new UploadPacer(() => Date.now(), network);
  return { network, pacer };
}
// What the providers do for each queue: the pacer's wake-up, a 60 s timer and a resume listener.
// Returns what a provider's cleanup does.
function drive(w: World, pacer: UploadPacer, network: Connectivity, paced = true) {
  const stops: (() => void)[] = [];
  for (const name of STORE_NAMES) {
    const run = () => void w.syncs[name]().catch(() => {});
    if (!paced) {
      const timer = setInterval(run, 60_000);
      stops.push(() => clearInterval(timer));
      continue;
    }
    const pace = pacedSync(run, pacer);
    const timer = setInterval(pace.automatic, 60_000);
    const listener = network.subscribe(pace.automatic);
    stops.push(() => {
      clearInterval(timer);
      listener();
      pace.remove();
    });
  }
  return () => stops.forEach((stop) => stop());
}
async function advance(seconds: number) {
  for (let s = 0; s < seconds; s++) {
    mock.timers.tick(1000);
    await settle();
  }
}
const rounds = (w: World, from = START) => {
  const times = [...new Set(w.attempts.map((a) => (a.at - from) / 1000))];
  return times;
};
const perStore = (w: World) => {
  const out: Record<string, number> = {};
  for (const a of w.attempts) out[a.store] = (out[a.store] ?? 0) + 1;
  return out;
};

async function failingRun(answer: '429' | '503', paced: boolean, seconds: number) {
  clock();
  const { pacer, network } = rig();
  const w = await world(paced ? pacer : undefined);
  w.attempts.length = 0;
  w.state.answer = answer;
  drive(w, pacer, network, paced);
  await advance(seconds);
  const out = { w, pacer, network };
  return out;
}

for (const answer of ['429', '503'] as const) {
  test(`${answer} for ten minutes: far fewer attempts than a retry every minute, and they thin out`, async () => {
    const before = await failingRun(answer, false, 600);
    const unpaced = before.w.attempts.length;
    const unpacedPerStore = perStore(before.w);
    before.w.cancelAll();
    mock.timers.reset();
    const after = await failingRun(answer, true, 600);
    const paced = after.w.attempts.length;
    console.log(
      `${answer}: main ${unpaced} attempts ${JSON.stringify(unpacedPerStore)} at ${JSON.stringify(rounds(before.w))};`,
      `paced ${paced} ${JSON.stringify(perStore(after.w))} at ${JSON.stringify(rounds(after.w))}`,
    );
    assert.equal(Object.keys(unpacedPerStore).length, 7, 'every store retried on main');
    assert.ok(unpaced >= 60, `main retries every minute from every store: ${unpaced}`);
    // 60, 90, 150, 270, 510: five rounds of seven.
    assert.deepEqual(rounds(after.w), [60, 90, 150, 270, 510]);
    assert.ok(paced <= 35 && paced < unpaced / 1.9, `${paced} against ${unpaced}`);
    assert.deepEqual(Object.keys(perStore(after.w)).sort(), [...STORE_NAMES].sort());
    after.w.cancelAll();
  });
}

test('the gap between attempts grows 30 s, 60 s, 120 s, 240 s, 300 s, 300 s', async () => {
  const { w } = await failingRun('503', true, 1800);
  const at = rounds(w);
  const gaps = at.slice(1).map((t, i) => t - at[i]);
  assert.deepEqual(gaps.slice(0, 6), [30, 60, 120, 240, 300, 300]);
  w.cancelAll();
});

test('a 429 with Retry-After: 20 holds every store for 20 s, then they try once', async () => {
  clock();
  const { pacer, network } = rig();
  const w = await world(pacer);
  w.attempts.length = 0;
  w.state.answer = '429';
  w.state.retryAfterSeconds = 20;
  drive(w, pacer, network);
  await advance(60);
  assert.equal(w.attempts.length, 7, 'the 60 s tick: one attempt per store');
  await advance(19);
  assert.equal(w.attempts.length, 7, 'nothing at 19 s');
  await advance(1);
  assert.equal(w.attempts.length, 14, 'one attempt per store at 20 s');
  w.cancelAll();
});

test('a Retry-After longer than five minutes is held to five minutes', async () => {
  clock();
  const { pacer } = rig();
  pacer.failed(900_000);
  mock.timers.tick(PACER_MAX_WAIT_MS - 1);
  assert.equal(pacer.waiting(), true);
  mock.timers.tick(1);
  assert.equal(pacer.waiting(), false);
});

test('the first success resets: the next failure waits 30 s again', async () => {
  clock();
  const { pacer, network } = rig();
  const w = await world(pacer);
  w.attempts.length = 0;
  w.state.answer = '503';
  drive(w, pacer, network);
  await advance(150); // fails at 60, 90, 150: the next wait is 120 s
  assert.equal(pacer.streak, 3);
  w.state.answer = 'ok';
  await advance(120); // the wake at 270 uploads everything
  assert.equal(pacer.streak, 0);
  assert.equal(pacer.waiting(), false);
  assert.ok(w.confirmed.length > 0, 'uploads were taken');
  // A new failure is the first of a new run.
  w.state.answer = '503';
  const sent = w.attempts.length;
  await w.stores.history.enqueue('exercise_log_delete', '2026-10-10', {
    exerciseLogId: '30000000-0000-4000-8000-000000000901',
  });
  await settle();
  assert.equal(w.attempts.length - sent, 1, 'a new change is tried at once');
  const failedAt = Date.now();
  assert.equal(pacer.streak, 1);
  await advance(29);
  const before = w.attempts.length;
  await advance(1);
  assert.ok(w.attempts.length > before, 'tried again 30 s after the failure');
  assert.equal(Date.now() - failedAt, PACER_FIRST_WAIT_MS);
  w.cancelAll();
});

test('a return to the network clears the wait and every store tries at once', async () => {
  clock();
  const { pacer, network } = rig();
  const w = await world(pacer);
  w.attempts.length = 0;
  w.state.answer = '429';
  drive(w, pacer, network);
  await advance(100); // failed at 60 and 90; waiting till 150
  assert.equal(pacer.waiting(), true);
  const before = w.attempts.length;
  network.failed(new Error('Network request failed'));
  network.reached();
  await settle();
  assert.equal(w.attempts.length, before + 7, 'one attempt per store, at once');
  assert.equal(pacer.streak, 1, 'the run started again with this failure');
  w.cancelAll();
});

test('Sync now during a long wait tries at once, once per store, and the wait carries on', async () => {
  clock();
  const { pacer, network } = rig();
  const w = await world(pacer);
  w.attempts.length = 0;
  w.state.answer = '503';
  drive(w, pacer, network);
  await advance(280); // 60, 90, 150, 270 failed: the wait is 300 s, to 570
  assert.equal(pacer.streak, 4);
  const before = w.attempts.length;
  // A person taps Sync now: each store is called directly, as the screens do.
  await Promise.all(STORE_NAMES.map((n) => w.syncs[n]().catch(() => {})));
  assert.equal(w.attempts.length, before + 7, 'one attempt per store');
  assert.equal(pacer.streak, 4, 'the failure did not restart the run');
  assert.equal(pacer.waiting(), true);
  // The next automatic attempt is still the wake at 510 s... the wait set at 270 ends at 510.
  await advance(229);
  assert.equal(w.attempts.length, before + 7);
  await advance(1);
  assert.equal(w.attempts.length, before + 14);
  w.cancelAll();
});

test('a burst of taps is one attempt per store per tap, no more', async () => {
  clock();
  const { pacer, network } = rig();
  const w = await world(pacer);
  w.attempts.length = 0;
  w.state.answer = '429';
  drive(w, pacer, network);
  await advance(60);
  const before = w.attempts.length;
  for (let tap = 0; tap < 3; tap++) await Promise.all(STORE_NAMES.map((n) => w.syncs[n]().catch(() => {})));
  assert.equal(w.attempts.length, before + 21);
  w.cancelAll();
});

test('a change refused for good in one store, with the route healthy, leaves the others alone', async () => {
  clock();
  const { pacer, network } = rig();
  const w = await world(pacer);
  w.attempts.length = 0;
  w.state.answer = 'ok';
  w.state.refuse = 'mood_logs';
  drive(w, pacer, network);
  await advance(60);
  assert.equal(pacer.waiting(), false, 'a refusal of one change is not the route failing');
  assert.equal(pacer.streak, 0);
  assert.ok(!w.confirmed.includes('home'));
  for (const name of STORE_NAMES.filter((n) => n !== 'home')) {
    assert.ok(w.confirmed.includes(name), `${name} uploaded on its tick`);
  }
  // The refused store counts the refusal exactly as before: one attempt, set-aside rules untouched.
  const operation = w.stores.home.getSnapshot().operations[0] as { attempts?: number };
  assert.equal(operation.attempts, 1);
  w.cancelAll();
});

test('sign-out during a wait: no attempt afterwards', async () => {
  clock();
  const { pacer, network } = rig();
  const w = await world(pacer);
  w.attempts.length = 0;
  w.state.answer = '503';
  const stop = drive(w, pacer, network);
  await advance(100);
  assert.equal(pacer.waiting(), true);
  const before = w.attempts.length;
  // What sign-out and clear account do: the session clears the pacer, the providers' cleanup runs
  // and the stores are cancelled.
  pacer.reset();
  stop();
  w.cancelAll();
  await advance(900);
  assert.equal(w.attempts.length, before, 'nothing reads or writes the old account');
});

test('a pacer reset leaves no wake-up behind', async () => {
  clock();
  const { pacer } = rig();
  let woke = 0;
  pacer.onDue(() => woke++);
  pacer.failed();
  pacer.reset();
  mock.timers.tick(PACER_MAX_WAIT_MS * 2);
  assert.equal(woke, 0);
});

test('the wait doubles to five minutes; failures inside a wait leave it where it was', () => {
  clock();
  const { pacer } = rig();
  const waits: number[] = [];
  for (let i = 0; i < 7; i++) {
    const at = Date.now();
    pacer.failed();
    pacer.failed(); // another store's attempt that was already out
    pacer.failed();
    let held = 0;
    while (pacer.waiting()) {
      mock.timers.tick(1000);
      held += 1000;
    }
    waits.push(held);
    assert.ok(Date.now() > at);
  }
  assert.deepEqual(waits, [30_000, 60_000, 120_000, 240_000, 300_000, 300_000, 300_000]);
});

test('a later Retry-After inside a wait extends it, a shorter one never shortens it', () => {
  clock();
  const { pacer } = rig();
  pacer.failed(60_000);
  pacer.failed(10_000);
  mock.timers.tick(59_000);
  assert.equal(pacer.waiting(), true);
  pacer.failed(120_000);
  mock.timers.tick(61_000);
  assert.equal(pacer.waiting(), true);
  mock.timers.tick(59_000);
  assert.equal(pacer.waiting(), false);
});

test('only a refusing, failing or hung route feeds the pacer', async () => {
  const { pacer } = rig();
  const answer = (error: unknown) => pacedPush(async () => { throw error; }, pacer).catch(() => {});
  const timeout = Object.assign(new Error('The request timed out.'), { name: 'TimeoutError' });
  for (const quiet of [
    new ApiError(401, undefined, undefined, '/api/sync/push', true),
    new ApiError(403, undefined, undefined, '/api/sync/push', true),
    new ApiError(400, undefined, undefined, '/api/sync/push', true),
    new ApiError(409, undefined, undefined, '/api/sync/push', true),
    new ApiError(422, undefined, undefined, '/api/sync/push', true),
    new Error('The account changed during the request.'),
    new Error('Network request failed'),
  ]) {
    await answer(quiet);
    assert.equal(pacer.waiting(), false, String((quiet as Error).message));
  }
  for (const loud of [new ApiError(429), new ApiError(500), new ApiError(503), new ApiError(502), timeout]) {
    pacer.reset();
    await answer(loud);
    assert.equal(pacer.waiting(), true, String((loud as Error).message));
  }
});

test('a 200 that holds an item for a server fault neither resets nor feeds the pacer; any other 200 resets', async () => {
  const { pacer } = rig();
  pacer.failed();
  await pacedPush(async () => ({ processed: 0, errors: [{ id: 'a', retryable: true }] }), pacer);
  assert.equal(pacer.waiting(), true);
  await pacedPush(async () => ({ processed: 0, errors: [{ id: 'a', retryable: false }] }), pacer);
  assert.equal(pacer.waiting(), false);
});

test('an answer that lands after the account changed paces nothing', async () => {
  const { pacer } = rig();
  await pacedPush(async () => { throw new ApiError(503); }, pacer, () => false).catch(() => {});
  assert.equal(pacer.waiting(), false);
});

test('the client reads Retry-After in whole seconds, and nothing else', async () => {
  const answer = (value: string | null) => {
    const api = createApiClient(
      'https://example.com',
      async () => 'token',
      (async () =>
        new Response(JSON.stringify({ error: 'Too many requests' }), {
          status: 429,
          headers: { 'content-type': 'application/json', ...(value === null ? {} : { 'retry-after': value }) },
        })) as unknown as typeof fetch,
    );
    return api.post('/api/sync/push', { mutations: [] }).catch((error: ApiError) => error.retryAfterMs);
  };
  assert.equal(await answer('35'), 35_000);
  assert.equal(await answer(' 7 '), 7000);
  assert.equal(await answer(null), undefined);
  assert.equal(await answer('Wed, 21 Oct 2026 07:28:00 GMT'), undefined);
  assert.equal(await answer('-5'), undefined);
});

// The session end to end: the real client and its wrapper around the push route.
const origin = 'https://example.com';
const KEY = 'fitnessai.session.v1';
const nowSeconds = () => Math.floor(Date.now() / 1000);
function session(push: () => Response) {
  const storage = new Map<string, string>([
    [
      KEY,
      JSON.stringify({
        origin,
        userId: 'user-1',
        accessToken: 'access-0',
        expiresAt: nowSeconds() + 86_000,
        refreshToken: `0000${'r'.repeat(39)}`,
        refreshExpiresAt: nowSeconds() + 20 * 86_400,
      }),
    ],
  ]);
  const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });
  const fetcher = (async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname;
    if (path === '/api/sync/push') return push();
    if (path === '/api/user/profile') {
      return json({ user: { id: 'user-1', email: 'me@example.com', name: 'Sam', timezone: null }, signInProviders: ['google'] });
    }
    return json({ ok: true });
  }) as typeof fetch;
  const platform: AuthPlatform = {
    fetch: fetcher,
    get: async (key) => storage.get(key) ?? null,
    set: async (key, value) => void storage.set(key, value),
    remove: async (key) => void storage.delete(key),
    random: async () => 'S'.repeat(43),
    challenge: async () => 'S'.repeat(43),
    open: async () => ({ type: 'cancel' }),
    dismiss() {},
  };
  return { controller: new AccountSession(origin, platform), json };
}

test('the session paces on a 429 with Retry-After, clears on a success, and clears on sign-out', async () => {
  uploadPacer.reset();
  let mode: 'limit' | 'ok' = 'limit';
  const f = session(() =>
    mode === 'limit'
      ? f.json({ error: 'Too many requests' }, 429, { 'retry-after': '20' })
      : f.json({ processed: 1, errors: [] }),
  );
  await f.controller.initialize(null);
  await assert.rejects(f.controller.dataReader!.post('/api/sync/push', { mutations: [] }), ApiError);
  assert.equal(uploadPacer.waiting(), true);
  mode = 'ok';
  await f.controller.dataReader!.post('/api/sync/push', { mutations: [] });
  assert.equal(uploadPacer.waiting(), false, 'the first success clears it');
  mode = 'limit';
  await assert.rejects(f.controller.dataReader!.post('/api/sync/push', { mutations: [] }), ApiError);
  assert.equal(uploadPacer.waiting(), true);
  await f.controller.signOut();
  assert.equal(uploadPacer.waiting(), false, 'sign-out clears it');
  uploadPacer.reset();
});

test('another route failing does not pace the push queues', async () => {
  uploadPacer.reset();
  const f = session(() => f.json({ processed: 1, errors: [] }));
  await f.controller.initialize(null);
  const reader = f.controller.dataReader!;
  uploadPacer.failed();
  await reader.post('/api/health-connect/sync', {});
  assert.equal(uploadPacer.waiting(), true, 'an answer from another route does not clear it');
  uploadPacer.reset();
});

// The providers hold the timers, and no React tree is rendered here, so this reads their source: each
// queue's 60 s timer and resume go through `pacedSync`, and none calls a sync from a timer directly.
test('every queue provider paces its timer and resume', () => {
  const files = [
    'src/features/workouts/logging/WorkoutJournalProvider.tsx',
    'src/features/workouts/data/WorkoutDataProvider.tsx',
    'src/features/workouts/data/HistoryQueueProvider.tsx',
    'src/features/health/data/HealthDataProvider.tsx',
    'src/features/home/data/HomeProvider.tsx',
    'src/features/activities/data/ActivityProvider.tsx',
    'src/features/nutrition/data/NutritionProvider.tsx',
  ];
  for (const file of files) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.match(source, /pacedSync\(/, file);
    const timer = source.match(/setInterval\(\(\) => \{[\s\S]*?\}, 60_?000\)/)?.[0] ?? '';
    assert.ok(timer.includes('pace.automatic()'), `${file}: the timer is paced`);
    assert.ok(!/\.sync\(\)/.test(timer), `${file}: the timer does not sync directly`);
  }
});
