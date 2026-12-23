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

test('a weigh-in dated ahead is kept, worded and does not hold up the next one', async () => {
  const storage = memoryStorage();
  let refuse = true;
  const sent: unknown[] = [];
  const outcomes: string[] = [];
  const connection = {
    origin: 'https://app.invalid',
    userId: 'u1',
    post: async (_path: string, body: unknown) => {
      if (refuse && (body as ScaleReading).rawHex === 'a')
        throw new ApiError(400, 'measured_at_ahead', undefined, undefined, true);
      sent.push(body);
      return { status: 'confirmed' };
    },
  };
  const outbox = new ScaleOutbox(storage, connection, (outcome) => outcomes.push(outcome.kind));
  await outbox.append(reading(60, 'a'));
  await outbox.append(reading(61, 'b'));
  await outbox.sync();
  assert.deepEqual(outcomes, ['refused', 'verdict']);
  assert.equal(outbox.pending(), 0);

  const reopened = new ScaleOutbox(storage, connection);
  await reopened.open();
  const [item] = reopened.failed();
  assert.equal(item.attempts, 0);
  assert.match(item.error, /^Dated ahead: the scale's or the phone's clock was wrong\./);

  // Retry sends the reading as it was taken; the server's verdict is not part of it.
  refuse = false;
  sent.length = 0;
  await reopened.retryRejected(item.id);
  assert.deepEqual(sent, [reading(60, 'a')]);
  assert.deepEqual(reopened.failed(), []);
});
