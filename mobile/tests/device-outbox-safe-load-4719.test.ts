// #4719: a failed or odd first read of the scale or strap queue never lets a later save overwrite
// the readings on disk; a 400 or 413 is counted and set aside for Sync health, not dropped; the
// cap's drop is reported.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_MUTATION_ATTEMPTS } from '@trainingai/shared/sync/push-retry';
import { ApiError } from '../src/features/account/api/client.ts';
import { ScaleOutbox, MAX_SAVED_READINGS, type ScaleReading } from '../src/features/devices/scale/ScaleOutbox.ts';
import { HrOutbox, UPLOAD_BATCH, MAX_SAVED_SAMPLES, type StrapSample } from '../src/features/devices/strap/HrOutbox.ts';
import { cutReadingsNote } from '../src/features/settings/data/device-uploads.ts';
import type { ScopedStorage } from '../src/core/storage/LocalStorage.ts';

function memoryStorage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  const storage: ScopedStorage & { values: Map<string, string>; failReads: number } = {
    values,
    failReads: 0,
    get: async (key) => {
      if (storage.failReads > 0) {
        storage.failReads--;
        throw new Error('database is locked');
      }
      return values.get(key) ?? null;
    },
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
  };
  return storage;
}
const instant = { wait: async () => {} };
const account = { origin: 'https://example.test', userId: 'u1' };
const reading = (n: number): ScaleReading => ({
  rawHex: `aa${n}`,
  weightKg: 60 + n,
  impedanceOhmsA: 500,
  impedanceOhmsB: 500,
  measuredAt: `2026-10-2${n}T01:00:00.000Z`,
});
const samples = (n: number, from = 1): StrapSample[] =>
  Array.from({ length: n }, (_, i) => ({ at: from + i, bpm: 100, rr: [] }));
const stored = (storage: { values: Map<string, string> }, key: string) =>
  JSON.parse(storage.values.get(key)!);
const refuse = (status: number) => new ApiError(status, undefined, undefined, undefined, true);

async function savedScale(storage: ReturnType<typeof memoryStorage>, count: number) {
  const first = new ScaleOutbox(storage, { ...account, post: async () => Promise.reject(new Error('offline')) }, undefined, instant);
  for (let n = 1; n <= count; n++) await first.append(reading(n));
}

test('scale: a failed first read, then an append, keeps the saved weigh-ins', async () => {
  const storage = memoryStorage();
  await savedScale(storage, 3);
  storage.failReads = 1;
  const outbox = new ScaleOutbox(storage, { ...account, post: async () => Promise.reject(new Error('offline')) }, undefined, instant);
  await outbox.append(reading(4));
  assert.equal(stored(storage, 'scale-outbox.v1').readings.length, 4);
});

test('scale: when every read fails nothing is written over the saved weigh-ins', async () => {
  const storage = memoryStorage();
  await savedScale(storage, 3);
  const before = storage.values.get('scale-outbox.v1');
  storage.failReads = 99;
  const outbox = new ScaleOutbox(storage, { ...account, post: async () => ({ status: 'confirmed' }) }, undefined, instant);
  await outbox.append(reading(4));
  await outbox.sync();
  assert.equal(storage.values.get('scale-outbox.v1'), before);
  // The reading taken meanwhile is held, and lands with the rest once the read works.
  storage.failReads = 0;
  await outbox.append(reading(5));
  assert.equal(stored(storage, 'scale-outbox.v1').readings.length, 5);
});

test('scale: unreadable saved data is kept under .corrupt, not overwritten', async () => {
  const storage = memoryStorage({ 'scale-outbox.v1': '{"version":2,"readings":' });
  const outbox = new ScaleOutbox(storage, { ...account, post: async () => ({}) }, undefined, instant);
  await outbox.append(reading(1));
  assert.equal(storage.values.get('scale-outbox.v1.corrupt'), '{"version":2,"readings":');
  assert.equal(stored(storage, 'scale-outbox.v1').readings.length, 1);
  // Valid JSON in the wrong shape (a newer app) is kept the same way.
  const other = memoryStorage({ 'scale-outbox.v1': '{"version":9}' });
  await new ScaleOutbox(other, { ...account, post: async () => ({}) }, undefined, instant).append(reading(1));
  assert.equal(other.values.get('scale-outbox.v1.corrupt'), '{"version":9}');
});

test('scale: a 413 is counted, kept, set aside after repeated refusals, and Retry / Discard work', async () => {
  const storage = memoryStorage();
  let clock = 1_000_000;
  let refusing = true;
  const outbox = new ScaleOutbox(
    storage,
    { ...account, post: async () => (refusing ? Promise.reject(refuse(413)) : { status: 'confirmed' }) },
    undefined,
    { ...instant, now: () => clock },
  );
  await outbox.append(reading(1));
  await outbox.sync();
  assert.equal(outbox.pending(), 1, 'kept after one refusal');
  assert.deepEqual(outbox.failed(), []);
  for (let i = 1; i < MAX_MUTATION_ATTEMPTS; i++) {
    clock += 3 * 60 * 60_000;
    await outbox.sync();
  }
  const failed = outbox.failed();
  assert.equal(failed.length, 1);
  assert.equal(failed[0].label, 'Weigh-in');
  assert.match(failed[0].error, /413/);
  assert.equal(outbox.pending(), 0, 'a set-aside reading is not waiting');
  assert.equal(stored(storage, 'scale-outbox.v1').readings.length, 1, 'still on the phone');
  // Retry: a fresh upload.
  refusing = false;
  await outbox.retryRejected(failed[0].id);
  assert.equal(outbox.failed().length, 0);
  assert.equal(outbox.retryState(failed[0].id), 'synced');
  // Discard removes a set-aside reading.
  refusing = true;
  await outbox.append(reading(2));
  for (let i = 0; i < MAX_MUTATION_ATTEMPTS; i++) {
    clock += 3 * 60 * 60_000;
    await outbox.sync();
  }
  await outbox.discardRejected(outbox.failed()[0].id);
  assert.equal(stored(storage, 'scale-outbox.v1').readings.length, 0);
});

test('scale: the cap drop is counted, saved, worded, and cleared by a clean upload', async () => {
  const storage = memoryStorage();
  let online = false;
  const outbox = new ScaleOutbox(
    storage,
    { ...account, post: async () => (online ? { status: 'confirmed' } : Promise.reject(new Error('offline'))) },
    undefined,
    instant,
  );
  for (let n = 0; n < MAX_SAVED_READINGS + 3; n++) await outbox.append({ ...reading(1), rawHex: `r${n}` });
  assert.equal(outbox.pending(), MAX_SAVED_READINGS);
  assert.equal(outbox.cutReadings(), 3);
  assert.equal(stored(storage, 'scale-outbox.v1').cut, 3);
  assert.match(cutReadingsNote(3)!, /3 weigh-ins/);
  assert.equal(cutReadingsNote(0), null);
  online = true;
  await outbox.sync();
  assert.equal(outbox.cutReadings(), 0);
});

test('strap: a failed first read, then an append, keeps the saved samples', async () => {
  const storage = memoryStorage();
  const first = new HrOutbox(storage, { ...account, post: async () => Promise.reject(new Error('offline')) }, undefined, instant);
  await first.append(samples(30));
  storage.failReads = 1;
  const outbox = new HrOutbox(storage, { ...account, post: async () => ({}) }, undefined, instant);
  await outbox.append(samples(5, 100));
  assert.equal(stored(storage, 'strap-hr-outbox.v1').samples.length, 35);
});

test('strap: unreadable saved data is kept under .corrupt', async () => {
  const storage = memoryStorage({ 'strap-hr-outbox.v1': 'not json' });
  const outbox = new HrOutbox(storage, { ...account, post: async () => ({}) }, undefined, instant);
  await outbox.append(samples(2));
  assert.equal(storage.values.get('strap-hr-outbox.v1.corrupt'), 'not json');
  assert.equal(stored(storage, 'strap-hr-outbox.v1').samples.length, 2);
});

test('strap: a refused batch is kept, set aside after repeated refusals, and Retry / Discard work', async () => {
  const storage = memoryStorage();
  let clock = 1_000_000;
  let refusing = true;
  const outbox = new HrOutbox(
    storage,
    { ...account, post: async () => (refusing ? Promise.reject(refuse(400)) : {}) },
    undefined,
    { ...instant, now: () => clock },
  );
  await outbox.append(samples(UPLOAD_BATCH + 7));
  await outbox.sync();
  assert.equal(outbox.pending(), UPLOAD_BATCH + 7, 'nothing dropped on the first refusal');
  assert.equal(outbox.refusedSamples(), 0);
  for (let i = 1; i < MAX_MUTATION_ATTEMPTS; i++) {
    clock += 3 * 60 * 60_000;
    await outbox.sync();
  }
  assert.equal(outbox.failed().length, 2);
  assert.equal(outbox.failed()[0].label, 'Strap heart rate');
  assert.equal(outbox.pending(), 0);
  assert.equal(stored(storage, 'strap-hr-outbox.v1').held.length, 2, 'still on the phone');
  refusing = false;
  await outbox.retryRejected(outbox.failed()[0].id);
  assert.equal(outbox.failed().length, 1);
  await outbox.discardRejected(outbox.failed()[0].id);
  assert.equal(outbox.failed().length, 0);
  assert.equal(outbox.refusedSamples(), 7);
});

test('scale: readings held in memory are counted as not saved, then written and cleared once a read works', async () => {
  const storage = memoryStorage();
  await savedScale(storage, 3);
  storage.failReads = 99;
  const outbox = new ScaleOutbox(storage, { ...account, post: async () => Promise.reject(new Error('offline')) }, undefined, instant);
  await outbox.append(reading(4));
  assert.equal(outbox.unsaved(), 1);
  assert.equal(stored(storage, 'scale-outbox.v1').readings.length, 3);
  storage.failReads = 0;
  await outbox.sync();
  assert.equal(outbox.unsaved(), 0);
  assert.equal(stored(storage, 'scale-outbox.v1').readings.length, 4);
});

test('scale: the result says not yet saved while the queue cannot be read', async () => {
  const { resultText } = await import('../src/features/devices/scale/labels.ts');
  assert.match(resultText({ kind: 'unsaved' }).title, /not yet saved on this phone/);
  const { unsavedNote } = await import('../src/features/settings/data/device-uploads.ts');
  assert.match(unsavedNote(2, 0)!, /^Not saved on this phone yet: 2 weigh-ins/);
  assert.equal(unsavedNote(0, 0), null);
});

test('strap: samples held in memory are counted as not saved, then written once a read works', async () => {
  const storage = memoryStorage();
  const first = new HrOutbox(storage, { ...account, post: async () => Promise.reject(new Error('offline')) }, undefined, instant);
  await first.append(samples(30));
  storage.failReads = 99;
  const outbox = new HrOutbox(storage, { ...account, post: async () => Promise.reject(new Error('offline')) }, undefined, instant);
  await outbox.append(samples(5, 100));
  assert.equal(outbox.unsavedSamples(), 5);
  storage.failReads = 0;
  await outbox.sync();
  assert.equal(outbox.unsavedSamples(), 0);
  assert.equal(stored(storage, 'strap-hr-outbox.v1').samples.length, 35);
});

test('strap: refused batches count inside the cap, and what the cap drops is reported', async () => {
  const storage = memoryStorage();
  let refusing = true;
  const outbox = new HrOutbox(
    storage,
    { ...account, post: async () => (refusing ? Promise.reject(refuse(400)) : {}) },
    undefined,
    instant,
  );
  await outbox.append(samples(UPLOAD_BATCH * 2));
  await outbox.sync();
  assert.equal(stored(storage, 'strap-hr-outbox.v1').held.length, 2);
  refusing = false;
  await outbox.append(samples(MAX_SAVED_SAMPLES, 10_000));
  const data = stored(storage, 'strap-hr-outbox.v1');
  const total = data.samples.length + data.held.reduce((n: number, b: { samples: unknown[] }) => n + b.samples.length, 0);
  assert.equal(total, MAX_SAVED_SAMPLES);
  assert.equal(outbox.cutSamples(), UPLOAD_BATCH * 2);
  assert.equal(data.held.length, 0, 'the oldest, refused batches went first');
});

test('strap: two held batches never share an id', async () => {
  const storage = memoryStorage();
  const outbox = new HrOutbox(storage, { ...account, post: async () => Promise.reject(refuse(400)) }, undefined, instant);
  await outbox.append(samples(UPLOAD_BATCH + 3, 1));
  await outbox.sync();
  const ids = stored(storage, 'strap-hr-outbox.v1').held.map((b: { id: string }) => b.id);
  assert.equal(new Set(ids).size, 2);
  assert.match(ids[0], /^1:500$/);
});
