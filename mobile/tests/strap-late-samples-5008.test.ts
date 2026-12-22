// #5008 — samples the server leaves out for their time are kept on the phone, listed in Sync health,
// and leave it only by being stored or discarded.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HrOutbox, MAX_SAVED_SAMPLES, type StrapSample } from '../src/features/devices/strap/HrOutbox.ts';
import { itemDetail, itemTitle } from '../src/features/activities/data/sync-health.ts';
import type { ScopedStorage } from '../src/core/storage/LocalStorage.ts';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const sample = (at: number): StrapSample => ({ at, bpm: 120, rr: [500] });

/** A server that keeps `keepDays` days and nothing from the future, answering as the route does. */
function server(keepDays: () => number) {
  const stored: number[] = [];
  return {
    stored,
    post: async (_path: string, body: unknown) => {
      const { samples } = body as { samples: StrapSample[] };
      const old = samples.filter((s) => s.at < NOW - keepDays() * DAY);
      const ahead = samples.filter((s) => s.at > NOW + 60_000);
      for (const s of samples) if (!old.includes(s) && !ahead.includes(s)) stored.push(s.at);
      return { ok: true, stored: samples.length - old.length - ahead.length, refusedOld: old.length, refusedFuture: ahead.length };
    },
  };
}
function memoryStorage(): ScopedStorage {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
  };
}
const account = { origin: 'https://example.test', userId: 'u1' };
const options = { now: () => NOW };

test('a mixed queue uploads the new and keeps the refused across a restart', async () => {
  const storage = memoryStorage();
  const api = server(() => 100);
  const outbox = new HrOutbox(storage, { ...account, post: api.post }, undefined, options);
  await outbox.append([sample(NOW - 6 * DAY), sample(NOW - 200 * DAY), sample(NOW + DAY), sample(NOW)]);
  await outbox.sync();
  assert.deepEqual(api.stored, [NOW - 6 * DAY, NOW]);
  assert.equal(outbox.pending(), 0);

  const reopened = new HrOutbox(storage, { ...account, post: api.post }, undefined, options);
  await reopened.open();
  const [old, ahead] = reopened.failed();
  assert.equal(itemTitle(old), 'Strap heart rate');
  assert.equal(itemDetail(old), '1 sample is older than the server keeps. Discard removes it.');
  // Correcting the clock leaves the sample's time wrong, so the line never says that fixes it.
  assert.equal(
    itemDetail(ahead),
    "1 sample is dated ahead: the phone's clock was wrong. Once that time has passed, Retry saves it at that wrong time. Discard removes it.",
  );
});

test('later batches join the same line, and the cap keeps the newest', async () => {
  const api = server(() => 100);
  const outbox = new HrOutbox(memoryStorage(), { ...account, post: api.post }, undefined, options);
  const late = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => sample(NOW - 200 * DAY + (from + i) * 1000));
  await outbox.append(late(0, 1200));
  await outbox.sync();
  assert.equal(outbox.failed().length, 1);
  assert.equal(outbox.failed()[0].error, '1,200 samples are older than the server keeps. Discard removes them.');

  await outbox.append(late(1200, MAX_SAVED_SAMPLES));
  await outbox.sync();
  assert.equal(outbox.failed()[0].error, '14,400 samples are older than the server keeps. Discard removes them.');
  assert.equal(outbox.refusedSamples(), 1200);
  // The set-aside pile does not eat into the room for the recording in progress.
  await outbox.append([sample(NOW)]);
  assert.equal(outbox.cutSamples(), 0);
});

test('Retry sends only what is kept, and only what the server stores leaves the phone', async () => {
  let keepDays = 100;
  const api = server(() => keepDays);
  const outbox = new HrOutbox(memoryStorage(), { ...account, post: api.post }, undefined, options);
  await outbox.append([sample(NOW - 150 * DAY), sample(NOW - 200 * DAY)]);
  await outbox.sync();
  const { id } = outbox.failed()[0];

  await outbox.retryRejected(id);
  assert.equal(outbox.retryState(id), 'failing');
  keepDays = 179;
  await outbox.retryRejected(id);
  assert.deepEqual(api.stored, [NOW - 150 * DAY]);
  assert.equal(outbox.failed()[0].error, '1 sample is older than the server keeps. Discard removes it.');

  await outbox.discardRejected(id);
  assert.equal(outbox.failed().length, 0);
  assert.equal(outbox.refusedSamples(), 1);
});

test('a Retry with no connection loses nothing', async () => {
  let online = true;
  const api = server(() => 100);
  const outbox = new HrOutbox(
    memoryStorage(),
    { ...account, post: async (p, b) => (online ? api.post(p, b) : Promise.reject(new Error('offline'))) },
    undefined,
    options,
  );
  await outbox.append([sample(NOW - 200 * DAY)]);
  await outbox.sync();
  online = false;
  const { id } = outbox.failed()[0];
  await outbox.retryRejected(id);
  assert.equal(outbox.retryState(id), 'failing');
});

test('an answer from a server that says nothing about refusals is a plain success', async () => {
  const outbox = new HrOutbox(memoryStorage(), { ...account, post: async () => ({ ok: true, stored: 1 }) });
  await outbox.append([sample(NOW)]);
  await outbox.sync();
  assert.equal(outbox.pending(), 0);
  assert.equal(outbox.failed().length, 0);
});

test('a Retry answered by a server that says nothing about refusals keeps the samples', async () => {
  let counts = true;
  const api = server(() => 100);
  const outbox = new HrOutbox(
    memoryStorage(),
    { ...account, post: async (p, b) => (counts ? api.post(p, b) : { ok: true, stored: 0 }) },
    undefined,
    options,
  );
  await outbox.append([sample(NOW + DAY)]);
  await outbox.sync();
  counts = false;
  const { id } = outbox.failed()[0];
  await outbox.retryRejected(id);
  assert.equal(outbox.retryState(id), 'failing');
});
