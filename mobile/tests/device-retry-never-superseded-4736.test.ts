// #4736: the scale and strap outboxes have a Retry, but no reading in them can be replaced by a
// later one, so Retry never drops a set-aside reading (the rule in core/sync/retry-rule.ts has
// nothing to decide there). The server files each scale reading as its own row, and the day's weight
// is the lowest reading whatever order they arrive in; a strap sample at an existing timestamp keeps
// the first write. A set-aside reading is therefore sent as it was, after any later one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_MUTATION_ATTEMPTS } from '@trainingai/shared/sync/push-retry';
import { ApiError } from '../src/features/account/api/client.ts';
import { ScaleOutbox, type ScaleReading } from '../src/features/devices/scale/ScaleOutbox.ts';
import { HrOutbox, UPLOAD_BATCH, type StrapSample } from '../src/features/devices/strap/HrOutbox.ts';
import type { ScopedStorage } from '../src/core/storage/LocalStorage.ts';

function memoryStorage() {
  const values = new Map<string, string>();
  const storage: ScopedStorage = {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
  };
  return storage;
}
const account = { origin: 'https://example.test', userId: 'u1' };
const refused = () => new ApiError(413, undefined, undefined, undefined, true);
const hours = (n: number) => n * 60 * 60_000;
const reading = (n: number): ScaleReading => ({
  rawHex: `aa${n}`,
  weightKg: 60 + n,
  impedanceOhmsA: 500,
  impedanceOhmsB: 500,
  measuredAt: `2026-10-2${n}T01:00:00.000Z`,
});

test('scale: a set-aside weigh-in is sent unchanged by Retry, after a later one was accepted', async () => {
  const sent: ScaleReading[] = [];
  let refusing = true;
  let clock = 1_000_000;
  const outbox = new ScaleOutbox(
    memoryStorage(),
    {
      ...account,
      post: async (_path: string, body: unknown) => {
        const next = body as ScaleReading;
        if (next.rawHex === 'aa1' && refusing) throw refused();
        sent.push(next);
        return { status: 'confirmed' };
      },
    },
    undefined,
    { wait: async () => {}, now: () => clock },
  );
  await outbox.append(reading(1));
  for (let n = 0; n < MAX_MUTATION_ATTEMPTS; n++) {
    clock += hours(3);
    await outbox.sync();
  }
  await outbox.append(reading(2));
  await outbox.sync();
  assert.deepEqual(sent.map((x) => x.rawHex), ['aa2'], 'the later reading went up first');
  const [item] = outbox.failed();
  assert.ok(item, 'the older reading is set aside');
  refusing = false;
  await outbox.retryRejected(item.id);
  assert.deepEqual(sent.map((x) => x.rawHex), ['aa2', 'aa1'], 'sent after the later one, not dropped');
  const resent = sent[1];
  assert.equal(resent.measuredAt, reading(1).measuredAt, 'filed on the day it was taken');
  assert.equal(resent.weightKg, reading(1).weightKg);
  assert.equal(outbox.failed().length, 0);
});

test('strap: a set-aside batch is sent unchanged by Retry, after later samples were accepted', async () => {
  const posts: StrapSample[][] = [];
  let refusing = true;
  let clock = 1_000_000;
  const older: StrapSample[] = Array.from({ length: 3 }, (_, i) => ({ at: 1 + i, bpm: 100 + i, rr: [] }));
  const newer: StrapSample[] = Array.from({ length: 3 }, (_, i) => ({ at: 5000 + i, bpm: 90 + i, rr: [] }));
  const outbox = new HrOutbox(
    memoryStorage(),
    {
      ...account,
      post: async (_path: string, body: unknown) => {
        const batch = (body as { samples: StrapSample[] }).samples;
        if (batch[0].at === 1 && refusing) throw refused();
        posts.push(batch);
        return {};
      },
    },
    undefined,
    { wait: async () => {}, now: () => clock },
  );
  assert.ok(UPLOAD_BATCH > older.length);
  await outbox.append(older);
  for (let n = 0; n < MAX_MUTATION_ATTEMPTS; n++) {
    clock += hours(3);
    await outbox.sync();
  }
  await outbox.append(newer);
  await outbox.sync();
  assert.deepEqual(posts, [newer], 'the later samples went up first');
  const [item] = outbox.failed();
  assert.ok(item, 'the older batch is set aside');
  refusing = false;
  await outbox.retryRejected(item.id);
  assert.deepEqual(posts, [newer, older], 'the older batch goes up as it was, after the later one');
  assert.equal(outbox.failed().length, 0);
});
