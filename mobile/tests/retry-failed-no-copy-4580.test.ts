// #4580 item 3. The one-minute retry pass read again only a view that had saved data, so a first open
// whose read was refused (a 503 on `activity-detection/walks`, `run-type-stats`) stayed empty until a
// screen remounted. A view with no copy is now read again through the same backoff, while a screen is
// reading it. Made-up data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { ApiError } from '../src/features/account/api/client.ts';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { sqliteFixture } from './storage-fixture.ts';

const spec = { path: '/api/activity-detection/walks', schema: z.object({ value: z.number() }) };
const start = Date.parse('2026-12-10T02:00:00Z');

async function fixture(t: { after: (f: () => void) => void }, failure: () => unknown, answers: () => unknown = () => ({ value: 1 })) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let clock = start;
  let reads = 0;
  let failing = true;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => {
      reads++;
      if (failing) throw failure();
      return answers();
    },
    post: async () => ({}),
  };
  const open = () => new WorkoutResources(scope, connection, () => clock);
  return {
    open,
    reads: () => reads,
    heal: () => void (failing = false),
    fail: () => void (failing = true),
    tick: (ms: number) => void (clock += ms),
  };
}
const refused = () => new ApiError(503);

/** What the one-minute pass does over `minutes` with the screen open: the reads it makes. */
async function hour(resources: WorkoutResources, f: Awaited<ReturnType<typeof fixture>>, minutes = 60) {
  const before = f.reads();
  for (let i = 0; i < minutes; i++) {
    f.tick(60_000);
    await resources.retryFailed();
  }
  return f.reads() - before;
}

test('#4580 a refused read with no saved copy is read again by the pass, on the back-off', async (t) => {
  const f = await fixture(t, refused);
  const resources = f.open();
  const release = resources.watch(spec);
  await resources.load(spec);
  assert.equal(f.reads(), 1);
  assert.equal(resources.state(spec).data, null);
  assert.ok(resources.state(spec).error, 'the notice is up');
  // Not before the first back-off (30 s): a pass at +20 s reads nothing.
  f.tick(20_000);
  await resources.retryFailed();
  assert.equal(f.reads(), 1);
  f.tick(40_000);
  await resources.retryFailed();
  assert.equal(f.reads(), 2, 'read again once the back-off passed');
  // The server answers: the next pass fills the view and clears the notice.
  f.heal();
  f.tick(120_000);
  await resources.retryFailed();
  assert.equal(resources.state(spec).data?.value, 1);
  assert.equal(resources.state(spec).error, null);
  const settled = f.reads();
  await resources.retryFailed();
  assert.equal(f.reads(), settled, 'nothing more once it has loaded');
  release();
});

test('#4580 an hour of refusals with the screen open costs the policy\'s count of requests, with or without a saved copy', async (t) => {
  const none = await fixture(t, refused);
  const noCopy = none.open();
  noCopy.watch(spec);
  await noCopy.load(spec);
  const withoutCopy = await hour(noCopy, none);
  assert.ok(withoutCopy >= 12 && withoutCopy <= 16, `${withoutCopy} requests in an hour`);

  // A saved copy that then fails to refresh, which the pass already retried: the same count.
  const kept = await fixture(t, refused);
  kept.heal();
  const resources = kept.open();
  resources.watch(spec);
  await resources.load(spec);
  assert.equal(resources.state(spec).data?.value, 1);
  kept.tick(6 * 60_000);
  kept.fail();
  await resources.load(spec);
  assert.match(resources.state(spec).error ?? '', /Showing saved data/);
  const withCopy = await hour(resources, kept);
  assert.equal(withoutCopy, withCopy, 'the same policy, so the same count');
});

test('#4580 with a saved copy the pass reads on the same schedule as before and clears the notice', async (t) => {
  const f = await fixture(t, refused);
  f.heal();
  const resources = f.open();
  resources.watch(spec);
  await resources.load(spec);
  f.tick(6 * 60_000);
  f.fail();
  await resources.load(spec);
  const reads = f.reads();
  f.tick(20_000);
  await resources.retryFailed();
  assert.equal(f.reads(), reads, 'not before the back-off');
  f.tick(40_000);
  f.heal();
  await resources.retryFailed();
  assert.equal(f.reads(), reads + 1);
  assert.equal(resources.state(spec).error, null);
});

for (const [name, failure] of [
  ['401', () => new ApiError(401, undefined, undefined, undefined, true)],
  ['403', () => new ApiError(403)],
  ['404', () => new ApiError(404, undefined, undefined, undefined, true)],
  ['schema failure', () => new z.ZodError([])],
] as const) {
  test(`#4580 a ${name} read with no saved copy is not read again by the pass`, async (t) => {
    const f = await fixture(t, failure);
    const resources = f.open();
    resources.watch(spec);
    await resources.load(spec);
    assert.equal(f.reads(), 1);
    assert.equal(await hour(resources, f, 20), 0);
  });
}

test('#4580 the pass re-reads behind the notice: no spinner replaces it, and a tap on Retry still spins', async (t) => {
  const f = await fixture(t, refused);
  const resources = f.open();
  const release = resources.watch(spec);
  // Every state the screen is handed, in order.
  const seen: { loading: boolean; error: string | null }[] = [];
  const stop = resources.subscribe(() => {
    const s = resources.state(spec);
    seen.push({ loading: s.loading, error: s.error });
  });
  await resources.load(spec);
  assert.ok(seen.some((s) => s.loading), 'the first read spins: there is nothing to show yet');
  assert.ok(resources.state(spec).error);
  // The pass tries again, and fails again: the notice never gives way to a spinner.
  seen.length = 0;
  f.tick(60_000);
  await resources.retryFailed();
  assert.equal(f.reads(), 2);
  assert.deepEqual(seen.filter((s) => s.loading), [], 'no spinner during the pass');
  assert.ok(seen.every((s) => s.error), 'the notice stays up throughout');
  // The person taps Retry: that one spins, as before.
  seen.length = 0;
  await resources.load(spec, true);
  assert.ok(seen.some((s) => s.loading && s.error === null), 'a manual retry clears the notice and spins');
  // The pass succeeds: the view fills.
  f.heal();
  seen.length = 0;
  f.tick(600_000);
  await resources.retryFailed();
  assert.equal(resources.state(spec).data?.value, 1);
  assert.equal(resources.state(spec).error, null);
  assert.deepEqual(seen.filter((s) => s.loading), []);
  stop();
  release();
});

// The 4xx answers that do mean "ask again": a request that timed out, one sent too early, and a rate limit.
// So do a server fault and a request that never connected.
for (const [name, failure] of [
  ['408', () => new ApiError(408)],
  ['425', () => new ApiError(425)],
  ['429', () => new ApiError(429)],
  ['500', () => new ApiError(500)],
  ['network failure', () => new TypeError('Network request failed')],
] as const) {
  test(`#4580 a ${name} read with no saved copy is read again by the pass`, async (t) => {
    const f = await fixture(t, failure);
    const resources = f.open();
    resources.watch(spec);
    await resources.load(spec);
    assert.equal(f.reads(), 1);
    assert.ok((await hour(resources, f, 20)) > 0, `${name} is retried`);
  });
}

test('#4580 a view no screen is reading is not read again', async (t) => {
  const f = await fixture(t, refused);
  const resources = f.open();
  const release = resources.watch(spec);
  await resources.load(spec);
  release();
  assert.equal(await hour(resources, f, 20), 0);
  // A screen that opens again reads it, as before.
  resources.watch(spec);
  f.tick(60_000);
  await resources.retryFailed();
  assert.equal(f.reads(), 2);
});
