// #4469 item 3: while the upload route refuses or fails, the queues' own retries wait for one shared
// pacer instead of each asking again every minute. Real stores, one counting connection, a fake
// clock; made-up values throughout. The queues' own timer is driven the way the providers wire it:
// a 60 s interval and the resume listener, both through `pacedSync`. The providers themselves are
// mounted in upload-providers-4469.test.ts.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { ApiError, createApiClient } from '../src/features/account/api/client.ts';
import { AccountSession } from '../src/features/account/session.ts';
import type { AuthPlatform } from '../src/features/account/session.ts';
import { Connectivity } from '../src/core/sync/Connectivity.ts';
import {
  PACER_FIRST_WAIT_MS,
  PACER_MAX_WAIT_MS,
  PACER_MIN_RATE_WAIT_MS,
  PACER_RATE_WAIT_MS,
  UploadPacer,
  pacedPush,
  pacedSync,
  uploadPacer,
} from '../src/core/sync/UploadPacer.ts';
import { historyUploads } from '../src/features/settings/data/history-uploads.ts';
import { STORE_NAMES, world, type Answer, type World } from './upload-world-4469.ts';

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
// Returns what a provider's cleanup does, and the queues' resume callbacks.
function drive(w: World, pacer: UploadPacer, network: Connectivity, paced = true) {
  const stops: (() => void)[] = [];
  const resumes: (() => void)[] = [];
  for (const name of STORE_NAMES) {
    const run = () => void w.syncs[name]().catch(() => {});
    if (!paced) {
      const timer = setInterval(run, 60_000);
      stops.push(() => clearInterval(timer));
      resumes.push(run);
      continue;
    }
    const pace = pacedSync(run, name, () => true, pacer);
    const timer = setInterval(pace.automatic, 60_000);
    const listener = network.subscribe(pace.resume);
    resumes.push(pace.resume);
    stops.push(() => {
      clearInterval(timer);
      listener();
      pace.remove();
    });
  }
  return Object.assign(() => stops.forEach((stop) => stop()), { resumes });
}
async function advance(seconds: number) {
  for (let s = 0; s < seconds; s++) {
    mock.timers.tick(1000);
    await settle();
  }
}
const rounds = (w: World, from = START) => [...new Set(w.attempts.map((a) => (a.at - from) / 1000))];
const perStore = (w: World) => {
  const out: Record<string, number> = {};
  for (const a of w.attempts) out[a.store] = (out[a.store] ?? 0) + 1;
  return out;
};
type Setup = (w: World) => void;
/** Ten minutes (or `seconds`) of one failing route, unpaced (what `main` does) or paced. */
async function run(setup: Setup, paced: boolean, seconds = 600, between?: (stop: ReturnType<typeof drive>, s: number) => void) {
  clock();
  const { pacer, network } = rig();
  const w = await world(paced ? pacer : undefined);
  w.attempts.length = 0;
  setup(w);
  const stop = drive(w, pacer, network, paced);
  for (let s = 0; s < seconds; s++) {
    if (between) between(stop, s);
    await advance(1);
  }
  const out = { w, pacer, network, stop };
  return out;
}
/** `main` and this PR side by side, each from a fresh clock. Logs the row the PR body quotes. */
async function versus(label: string, setup: Setup, between?: Parameters<typeof run>[3]) {
  const before = await run(setup, false, 600, between);
  const main = { total: before.w.attempts.length, per: perStore(before.w) };
  before.w.cancelAll();
  mock.timers.reset();
  const after = await run(setup, true, 600, between);
  const pr = { total: after.w.attempts.length, per: perStore(after.w) };
  console.log(`TABLE ${label}: main ${main.total}, this PR ${pr.total} at ${JSON.stringify(rounds(after.w))}`);
  for (const name of STORE_NAMES) {
    assert.ok((pr.per[name] ?? 0) <= (main.per[name] ?? 0), `${label}: ${name} ${pr.per[name]} against main ${main.per[name]}`);
  }
  assert.ok(pr.total <= main.total, `${label}: ${pr.total} against main ${main.total}`);
  return { main, pr, w: after.w };
}
const all = (answer: Answer, retryAfterSeconds?: number): Setup => (w) => {
  w.state.answer = answer;
  w.state.retryAfterSeconds = retryAfterSeconds;
};

// --- Never worse than main: every probe, per queue and in total.
test('429 with Retry-After: 35, ten minutes: no more attempts than main from any queue', async () => {
  const { pr, w } = await versus('429 Retry-After 35', all('429', 35));
  assert.ok(pr.total > 0);
  w.cancelAll();
});
test('429 with no header, ten minutes', async () => {
  const { w } = await versus('429 no header', all('429'));
  w.cancelAll();
});
test('503 with no header, ten minutes: 60, 120, 180, 300, 540 for every queue', async () => {
  const { pr, w } = await versus('503 no header', all('503'));
  assert.deepEqual(rounds(w), [60, 120, 180, 300, 540]);
  assert.equal(pr.total, 35);
  w.cancelAll();
});
for (const seconds of [0, 1]) {
  test(`503 with Retry-After: ${seconds}, ten minutes: the backoff wins, 3,787 attempts become 35`, async () => {
    const { pr, w } = await versus(`503 Retry-After ${seconds}`, all('503', seconds));
    assert.equal(pr.total, 35);
    w.cancelAll();
  });
}
test('503 with Retry-After: 120 waits at least the 120 s it asked for', async () => {
  const { w } = await versus('503 Retry-After 120', all('503', 120));
  const at = rounds(w);
  assert.ok(at.slice(1).every((t, i) => t - at[i] >= 60));
  w.cancelAll();
});
test('queue A always accepted while queue B always gets a 500: B is no worse than main', async () => {
  const { pr, main, w } = await versus('A accepted, B failing', (w) => {
    w.state.answer = 'ok';
    w.state.per = { health: '503' };
  });
  assert.equal(pr.per.health, 5);
  assert.equal(main.per.health, 10);
  w.cancelAll();
});
test('a return to the app every 45 s during a 503 sends no more than the 60 s timer did', async () => {
  const { w } = await versus('foreground every 45 s, 503', all('503'), (stop, s) => {
    if (s > 0 && s % 45 === 0) stop.resumes.forEach((resume) => resume());
  });
  w.cancelAll();
});
test('the gaps for a queue grow 30 s, 60 s, 120 s, 240 s, 300 s on its own failures', () => {
  clock();
  const { pacer } = rig();
  const waits: number[] = [];
  for (let i = 0; i < 7; i++) {
    pacer.failed('a');
    pacer.failed('a'); // an attempt that was already out
    let held = 0;
    while (pacer.waiting('a')) {
      mock.timers.tick(1000);
      held += 1000;
    }
    waits.push(held);
  }
  assert.deepEqual(waits, [30_000, 60_000, 120_000, 240_000, 300_000, 300_000, 300_000]);
});

// --- Two kinds of wait.
test('a 429 is one hold for every queue, advances no streak, and is the server\'s word floored at 5 s', () => {
  clock();
  const { pacer } = rig();
  pacer.rateLimited(20_000);
  for (const name of STORE_NAMES) {
    assert.equal(pacer.waiting(name), true);
    assert.equal(pacer.streak(name), 0);
  }
  mock.timers.tick(19_999);
  assert.equal(pacer.waiting('health'), true);
  mock.timers.tick(1);
  assert.equal(pacer.waiting('health'), false);
  pacer.rateLimited(1000);
  mock.timers.tick(PACER_MIN_RATE_WAIT_MS - 1);
  assert.equal(pacer.waiting('home'), true, 'a Retry-After of 1 is read as 5 s');
  mock.timers.tick(1);
  assert.equal(pacer.waiting('home'), false);
  pacer.rateLimited();
  mock.timers.tick(PACER_RATE_WAIT_MS - 1);
  assert.equal(pacer.waiting('home'), true, 'no header: 60 s');
  mock.timers.tick(1);
  assert.equal(pacer.waiting('home'), false);
  pacer.rateLimited(900_000);
  mock.timers.tick(PACER_MAX_WAIT_MS - 1);
  assert.equal(pacer.waiting('home'), true);
  mock.timers.tick(1);
  assert.equal(pacer.waiting('home'), false, 'capped at five minutes');
});
test('a 5xx on one queue holds that queue only', () => {
  clock();
  const { pacer } = rig();
  pacer.failed('health');
  assert.equal(pacer.waiting('health'), true);
  assert.equal(pacer.waiting('home'), false);
  assert.equal(pacer.streak('health'), 1);
  assert.equal(pacer.streak('home'), 0);
});
test('Retry-After on a 5xx lengthens the wait, never shortens it', () => {
  clock();
  const { pacer } = rig();
  pacer.failed('a', 0);
  mock.timers.tick(PACER_FIRST_WAIT_MS - 1);
  assert.equal(pacer.waiting('a'), true, 'Retry-After 0 is no shorter than the 30 s backoff');
  mock.timers.tick(1);
  assert.equal(pacer.waiting('a'), false);
  pacer.failed('a', 200_000); // second failure: backoff 60 s, asked 200 s
  mock.timers.tick(199_999);
  assert.equal(pacer.waiting('a'), true);
  mock.timers.tick(1);
  assert.equal(pacer.waiting('a'), false);
  pacer.reset();
  pacer.failed('a');
  pacer.failed('a', 120_000); // inside the wait: extends
  mock.timers.tick(119_999);
  assert.equal(pacer.waiting('a'), true);
});
for (const order of ['success first', 'failure first'] as const) {
  test(`another queue's success does not touch a failing queue (${order})`, () => {
    clock();
    const { pacer } = rig();
    if (order === 'success first') {
      pacer.succeeded('a');
      pacer.failed('b');
    } else {
      pacer.failed('b');
      pacer.succeeded('a');
    }
    assert.equal(pacer.waiting('b'), true);
    assert.equal(pacer.streak('b'), 1);
    mock.timers.tick(PACER_FIRST_WAIT_MS);
    pacer.succeeded('a');
    pacer.failed('b');
    assert.equal(pacer.streak('b'), 2, 'the streak kept growing: 60 s now, not 30 s');
    mock.timers.tick(PACER_FIRST_WAIT_MS * 2 - 1);
    assert.equal(pacer.waiting('b'), true);
  });
}
test("a queue's own accepted push ends its own streak", () => {
  clock();
  const { pacer } = rig();
  pacer.failed('b');
  pacer.failed('c');
  pacer.succeeded('b');
  assert.equal(pacer.waiting('b'), false);
  assert.equal(pacer.streak('b'), 0);
  assert.equal(pacer.waiting('c'), true);
});

// --- The clock cannot strand a queue.
test('the clock set back a day during a wait: the queue uploads again on its normal schedule', async () => {
  clock();
  let skew = 0; // the pacer's clock only: the timers keep their own time, as on a phone
  const network = new Connectivity(() => Date.now(), 0);
  const pacer = new UploadPacer(() => Date.now() + skew, network);
  const w = await world(pacer);
  w.attempts.length = 0;
  w.state.answer = '503';
  drive(w, pacer, network);
  await advance(60); // every queue fails once: held 30 s
  assert.equal(pacer.waiting('health'), true);
  skew = -86_400_000;
  assert.equal(pacer.waiting('health'), false, 'a hold far ahead of the clock is over');
  w.state.answer = 'ok';
  await advance(60);
  assert.deepEqual(new Set(w.confirmed), new Set(STORE_NAMES), 'every queue uploaded on its next tick');
  w.cancelAll();
});
test('a wake-up that fires early looks again instead of dropping the queue', async () => {
  clock();
  let skew = 0;
  const pacer = new UploadPacer(() => Date.now() + skew, new Connectivity(() => Date.now(), 0));
  let ran = 0;
  pacer.onDue('a', () => ran++);
  pacer.failed('a', 120_000); // held 120 s, wake-up set for 120 s
  skew = -30_000; // the clock stepped back 30 s: the timer fires 30 s before the hold is over
  mock.timers.tick(120_000);
  assert.equal(ran, 0, 'it was early');
  assert.equal(pacer.waiting('a'), true);
  mock.timers.tick(30_000);
  assert.equal(ran, 1, 'it looked again, and ran when the wait was over');
});
test('the wake-up does not run a queue while the app is in the background', () => {
  clock();
  const { pacer } = rig();
  let ran = 0;
  let foreground = false;
  pacer.onDue('a', () => ran++, () => foreground);
  pacer.failed('a', 120_000);
  mock.timers.tick(120_000);
  assert.equal(ran, 0);
  foreground = true;
  pacer.failed('a', 120_000);
  mock.timers.tick(120_000);
  assert.equal(ran, 1);
});

// --- Coming back to the app tries once.
test('a return to the app tries once if the last attempt was a minute ago, and keeps the streak', async () => {
  clock();
  const { pacer } = rig();
  let ran = 0;
  const pace = pacedSync(() => ran++, 'a', () => true, pacer);
  pacer.attempted('a');
  pacer.failed('a');
  pacer.failed('a'); // inside the wait
  mock.timers.tick(59_000);
  pace.resume();
  assert.equal(ran, 0, 'under a minute since the last attempt');
  mock.timers.tick(1000);
  pace.resume();
  assert.equal(ran, 1, 'a minute on: one attempt, though the wait is still running');
  pace.resume();
  assert.equal(ran, 1, 'and only one');
  assert.equal(pacer.streak('a'), 1, 'the streak is not reset');
  pace.remove();
});
test('a queue that failed an hour ago is tried at once on a return', () => {
  clock();
  const { pacer } = rig();
  let ran = 0;
  const pace = pacedSync(() => ran++, 'a', () => true, pacer);
  pacer.failed('a', 300_000);
  mock.timers.tick(3_600_000);
  pace.resume();
  assert.equal(ran, 1);
  pace.remove();
});

// --- What the old tests proved, per queue.
test('a return to the network clears every wait and every store tries at once', async () => {
  clock();
  const { pacer, network } = rig();
  const w = await world(pacer);
  w.attempts.length = 0;
  w.state.answer = '503';
  drive(w, pacer, network);
  await advance(70);
  assert.equal(pacer.waiting('health'), true);
  const before = w.attempts.length;
  network.failed(new Error('Network request failed'));
  network.reached();
  await settle();
  assert.equal(w.attempts.length, before + 7, 'one attempt per store, at once');
  assert.equal(pacer.streak('health'), 1, 'the run started again with this failure');
  w.cancelAll();
});
test('Sync now during a long wait tries at once, once per store, and the wait carries on', async () => {
  clock();
  const { pacer, network } = rig();
  const w = await world(pacer);
  w.attempts.length = 0;
  w.state.answer = '503';
  drive(w, pacer, network);
  await advance(190); // 60, 120, 180 failed: every queue waits 240 s, to 420
  assert.equal(pacer.streak('health'), 3);
  const before = w.attempts.length;
  await Promise.all(STORE_NAMES.map((n) => w.syncs[n]().catch(() => {})));
  assert.equal(w.attempts.length, before + 7, 'one attempt per store');
  assert.equal(pacer.streak('health'), 3, 'the failure did not restart the run');
  assert.equal(pacer.waiting('health'), true);
  await advance(100);
  assert.equal(w.attempts.length, before + 7, 'no automatic attempt inside the wait');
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
  for (const name of STORE_NAMES) assert.equal(pacer.waiting(name), false, name);
  assert.ok(!w.confirmed.includes('home'));
  for (const name of STORE_NAMES.filter((n) => n !== 'home')) {
    assert.ok(w.confirmed.includes(name), `${name} uploaded on its tick`);
  }
  const operation = w.stores.home.getSnapshot().operations[0] as { rejected?: { attempts?: number } };
  assert.equal(operation.rejected?.attempts, 1);
  w.cancelAll();
});
test('sign-out during a wait: no attempt afterwards, and an answer that lands later paces nothing', async () => {
  clock();
  const { pacer, network } = rig();
  const w = await world(pacer);
  w.attempts.length = 0;
  w.state.answer = '503';
  const stop = drive(w, pacer, network);
  await advance(70);
  assert.equal(pacer.waiting('health'), true);
  const before = w.attempts.length;
  pacer.reset();
  w.signOut();
  await w.syncs.health().catch(() => {}); // an upload still out when the account changed
  assert.equal(w.attempts.length, before + 1);
  assert.equal(pacer.waiting('health'), false, 'its answer paces nothing');
  stop();
  w.cancelAll();
  await advance(900);
  assert.equal(w.attempts.length, before + 1, 'nothing reads or writes the old account');
});
test('a pacer reset leaves no wake-up behind', async () => {
  clock();
  const { pacer } = rig();
  let woke = 0;
  pacer.onDue('a', () => woke++);
  pacer.failed('a', 120_000);
  pacer.reset();
  mock.timers.tick(PACER_MAX_WAIT_MS * 2);
  assert.equal(woke, 0);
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
    assert.equal(pacer.waiting('other'), false, String((quiet as Error).message));
  }
  for (const loud of [new ApiError(429), new ApiError(500), new ApiError(503), new ApiError(502), timeout]) {
    pacer.reset();
    await answer(loud);
    assert.equal(pacer.waiting('other'), true, String((loud as Error).message));
  }
});
test('a 200 that holds an item for a server fault neither resets nor feeds the pacer; any other 200 resets', async () => {
  const { pacer } = rig();
  pacer.failed('other');
  await pacedPush(async () => ({ processed: 0, errors: [{ id: 'a', retryable: true }] }), pacer);
  assert.equal(pacer.waiting('other'), true);
  await pacedPush(async () => ({ processed: 0, errors: [{ id: 'a', retryable: false }] }), pacer);
  assert.equal(pacer.waiting('other'), false);
});
test('an answer that lands after the account changed paces nothing', async () => {
  const { pacer } = rig();
  await pacedPush(async () => { throw new ApiError(503); }, pacer, () => false).catch(() => {});
  assert.equal(pacer.waiting('other'), false);
});
test("a push is the queue that started it: a 5xx counts against that queue only", async () => {
  const { pacer } = rig();
  await pacer.as('health', () => pacedPush(async () => { throw new ApiError(503); }, pacer)).catch(() => {});
  assert.equal(pacer.waiting('health'), true);
  assert.equal(pacer.waiting('home'), false);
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
    if (path === '/api/auth/apple/begin') {
      return json({ attemptId: '30000000-0000-4000-8000-000000000001', nonce: 'N'.repeat(43) });
    }
    if (path === '/api/auth/apple/complete') {
      return json({ ok: true, tokenType: 'Bearer', accessToken: 'access-1', expiresAt: nowSeconds() + 86_000 });
    }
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
    appleSignIn: async (_nonce, state) => ({ identityToken: 'apple-proof', state }),
  };
  return { controller: new AccountSession(origin, platform), json, storage };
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
  assert.equal(uploadPacer.waiting('other'), true);
  mode = 'ok';
  await f.controller.dataReader!.post('/api/sync/push', { mutations: [] });
  assert.equal(uploadPacer.waiting('other'), false, 'the first success clears it');
  mode = 'limit';
  await assert.rejects(f.controller.dataReader!.post('/api/sync/push', { mutations: [] }), ApiError);
  assert.equal(uploadPacer.waiting('other'), true);
  await f.controller.signOut();
  assert.equal(uploadPacer.waiting('other'), false, 'sign-out clears it');
  uploadPacer.reset();
});

test('a sign-in that replaces a live session, with no sign-out, clears the waits', async () => {
  uploadPacer.reset();
  const f = session(() => f.json({ processed: 1, errors: [] }));
  await f.controller.initialize(null);
  const reader = f.controller.dataReader;
  uploadPacer.failed('history');
  uploadPacer.rateLimited();
  await f.controller.signInWithApple();
  assert.equal(JSON.parse(f.storage.get(KEY)!).accessToken, 'access-1', 'the new session was saved');
  // The same user keeps the same reader, so only saving the session can have cleared the waits.
  assert.equal(f.controller.dataReader, reader);
  assert.equal(uploadPacer.waiting('history'), false);
  assert.equal(uploadPacer.streak('history'), 0);
  uploadPacer.reset();
});

test('building the reader for a newly opened account clears the waits, and reading it again does not', async () => {
  uploadPacer.reset();
  const f = session(() => f.json({ processed: 1, errors: [] }));
  // A session found at launch: nothing is saved and nobody signs out on the way to the reader.
  await f.controller.initialize(null);
  uploadPacer.failed('history');
  uploadPacer.rateLimited();
  assert.ok(f.controller.dataReader);
  assert.equal(uploadPacer.waiting('history'), false);
  assert.equal(uploadPacer.streak('history'), 0);
  uploadPacer.failed('history');
  assert.ok(f.controller.dataReader);
  assert.equal(uploadPacer.waiting('history'), true);
  uploadPacer.reset();
});

test('another route failing does not pace the push queues', async () => {
  uploadPacer.reset();
  const f = session(() => f.json({ processed: 1, errors: [] }));
  await f.controller.initialize(null);
  const reader = f.controller.dataReader!;
  uploadPacer.failed('other');
  await reader.post('/api/health-connect/sync', {});
  assert.equal(uploadPacer.waiting('other'), true, 'an answer from another route does not clear it');
  uploadPacer.reset();
});

test('a history download carrying on sends healthy queues at once, and failing ones once a minute', async () => {
  clock();
  const { pacer } = rig();
  const sent: string[] = [];
  const queue = (name: string) => ({ sync: async () => void sent.push(name) });
  const queues = { history: queue('history'), training: queue('training'), nutrition: queue('nutrition') };
  await Promise.all(historyUploads(queues, pacer));
  await Promise.all(historyUploads(queues, pacer));
  assert.equal(sent.length, 6, 'no wait: every call goes through');
  sent.length = 0;
  pacer.attempted('history');
  pacer.failed('history', 5 * 60_000);
  await advance(45);
  await Promise.all(historyUploads(queues, pacer));
  assert.deepEqual(sent, ['training', 'nutrition'], 'the failing queue was tried under a minute ago');
  sent.length = 0;
  await advance(45);
  await Promise.all(historyUploads(queues, pacer));
  await Promise.all(historyUploads(queues, pacer));
  assert.equal(sent.filter((name) => name === 'history').length, 1);
});
