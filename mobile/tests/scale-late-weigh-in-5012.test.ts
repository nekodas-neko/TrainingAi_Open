// #5012. A weigh-in the server will not file for its time stays on the phone and is listed in Sync
// health with why, and the readings behind it still upload.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScaleOutbox, type ScaleReading } from '../src/features/devices/scale/ScaleOutbox.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import type { ScopedStorage } from '../src/core/storage/LocalStorage.ts';

function memoryStorage(): ScopedStorage {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => {
      values.set(key, value);
    },
    remove: async (key) => {
      values.delete(key);
    },
  };
}
const reading = (weightKg: number, rawHex: string): ScaleReading => ({
  rawHex,
  weightKg,
  impedanceOhmsA: 500,
  impedanceOhmsB: 510,
  measuredAt: '2031-03-04T05:06:00.000Z',
});

/** An outbox whose server refuses frame `a` with `code` while `refuse` is on; `clock` is the phone's time. */
function refusing(code: string) {
  const world = { refuse: true, clock: 0, sent: [] as unknown[], outcomes: [] as string[] };
  const connection = {
    origin: 'https://app.invalid',
    userId: 'u1',
    post: async (_path: string, body: unknown) => {
      if (world.refuse && (body as ScaleReading).rawHex === 'a')
        throw new ApiError(400, code, undefined, undefined, true);
      world.sent.push(body);
      return { status: 'confirmed' };
    },
  };
  const storage = memoryStorage();
  const open = () =>
    new ScaleOutbox(storage, connection, (outcome) => world.outcomes.push(outcome.kind), { now: () => world.clock });
  return { world, open };
}

test('a weigh-in dated too long ago is set aside at once, worded, and does not hold up the next one', async () => {
  const { world, open } = refusing('measured_at_old');
  const outbox = open();
  await outbox.append(reading(60, 'a'));
  await outbox.append(reading(61, 'b'));
  await outbox.sync();
  assert.deepEqual(world.outcomes, ['refused', 'verdict']);
  assert.equal(outbox.pending(), 0);

  const reopened = open();
  await reopened.open();
  const [item] = reopened.failed();
  assert.equal(item.attempts, 0);
  assert.match(item.error, /^Dated too long ago to file: the scale's or the phone's clock may be wrong\./);

  // Retry sends the reading as it was taken; the server's verdict is not part of it.
  world.refuse = false;
  world.sent.length = 0;
  await reopened.retryRejected(item.id);
  assert.deepEqual(world.sent, [reading(60, 'a')]);
  assert.deepEqual(reopened.failed(), []);
});

test('a weigh-in from a phone a little fast stays waiting and is filed by a later try, untouched', async () => {
  const { world, open } = refusing('measured_at_ahead');
  const outbox = open();
  await outbox.append(reading(60, 'a'));
  await outbox.append(reading(61, 'b'));
  await outbox.sync();
  assert.deepEqual(world.outcomes, ['verdict']);
  assert.equal(outbox.pending(), 1);
  assert.deepEqual(outbox.failed(), []);

  world.refuse = false;
  await outbox.sync();
  assert.equal(outbox.pending(), 1, 'still waiting out the pause after a refusal');
  world.clock += 60_000;
  world.sent.length = 0;
  await outbox.sync();
  assert.deepEqual(world.sent, [reading(60, 'a')]);
  assert.equal(outbox.pending(), 0);
});

test('a weigh-in that stays dated ahead is set aside after repeated refusals, with why', async () => {
  const { world, open } = refusing('measured_at_ahead');
  const outbox = open();
  await outbox.append(reading(60, 'a'));
  for (let i = 0; i < 5; i++) {
    await outbox.sync();
    world.clock += 2 * 60 * 60_000;
  }
  assert.deepEqual(world.outcomes, ['refused']);
  assert.equal(outbox.pending(), 0);
  const [item] = outbox.failed();
  assert.equal(item.attempts, 5);
  assert.match(item.error, /^Dated ahead: the scale's or the phone's clock was wrong\./);
});

test('Retry on one still dated ahead sets it aside again at once, with why and Discard (#5062)', async () => {
  const { world, open } = refusing('measured_at_ahead');
  const outbox = open();
  await outbox.append(reading(60, 'a'));
  for (let i = 0; i < 5; i++) {
    await outbox.sync();
    world.clock += 2 * 60 * 60_000;
  }
  const [item] = outbox.failed();

  await outbox.retryRejected(item.id);
  const [again] = outbox.failed();
  assert.match(again.error, /^Dated ahead:/);
  assert.equal(outbox.retryState(item.id), 'failing');
  assert.equal(outbox.pending(), 0);
  await outbox.discardRejected(again.id);
  assert.deepEqual(outbox.failed(), []);
});

test('a Retry with no connection leaves it waiting, and one after its time files it (#5062)', async () => {
  const { world, open } = refusing('measured_at_old');
  const outbox = open();
  await outbox.append(reading(60, 'a'));
  await outbox.sync();
  world.refuse = false;
  const [item] = outbox.failed();
  await outbox.retryRejected(item.id);
  assert.equal(outbox.retryState(item.id), 'synced');

  const ahead = refusing('measured_at_ahead');
  const second = ahead.open();
  await second.append(reading(60, 'a'));
  for (let i = 0; i < 5; i++) {
    await second.sync();
    ahead.world.clock += 2 * 60 * 60_000;
  }
  ahead.world.refuse = false;
  await second.retryRejected(second.failed()[0].id);
  assert.equal(ahead.world.sent.length, 1);
  assert.deepEqual(second.failed(), []);
});
