import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, HistoryDownload, RetryLater, NoAnswer, type HistoryDomain } from '../src/core/sync/HistoryDownload.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { sqliteFixture } from './storage-fixture.ts';

async function openStorage(t: { after(fn: () => void): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  return { storage: await createLocalStorage(db.database) };
}

// #4565 item 4: a failed write on the phone is not "no connection", and is not retried on each return.
// thrown value → kind (the text of each kind is unchanged except the new `local` one).
test('classify: thrown value → kind', () => {
  const rows: [unknown, string][] = [
    [new TypeError('Network request failed'), 'offline'],
    [new Error('fetch failed: java.net.SocketException: Socket closed'), 'offline'],
    [Object.assign(new Error('x'), { name: 'TimeoutError' }), 'offline'],
    [Object.assign(new Error('x'), { name: 'AbortError' }), 'offline'],
    ['a thrown string', 'offline'],
    [new ApiError(401), 'account'],
    [new ApiError(429), 'busy'],
    [new ApiError(500), 'unreadable'],
    [new RetryLater(), 'busy'],
    [new NoAnswer('no answer'), 'slow'],
    [new Error('database or disk is full'), 'local'],
    [new Error('SQLITE_FULL'), 'local'],
  ];
  for (const [error, kind] of rows) assert.equal(classify(error), kind, String(error));
});

test('a full disk says it could not save, and the foreground does not retry it', async (t) => {
  const { storage } = await openStorage(t);
  const scope = storage.account('https://example.com', 'one');
  let reads = 0;
  const domain: HistoryDomain = {
    id: 'days', label: 'Days', unit: 'day', keys: ['2026-01-15'],
    fetch: async () => {
      reads++;
      throw new Error('database or disk is full');
    },
  };
  const download = new HistoryDownload(scope, { origin: 'https://example.com', userId: 'one' }, () => [domain], async () => {});
  await download.start({ anchor: '2026-01-15', days: 1 });
  assert.equal(download.getSnapshot().status, 'failed');
  assert.match(download.getSnapshot().error ?? '', /could not save to this phone.*Resume/i);
  assert.doesNotMatch(download.getSnapshot().error ?? '', /no connection/);
  const before = reads;
  await download.resumeIfInterrupted();
  await download.resumeIfInterrupted();
  assert.equal(reads, before, 'foreground returns do not retry a local write failure');
  await download.resume();
  assert.ok(reads > before, 'the Resume button still tries again');
});

test('a connection failure is still retried on a return to the foreground', async (t) => {
  const { storage } = await openStorage(t);
  const scope = storage.account('https://example.com', 'one');
  let reads = 0;
  const domain: HistoryDomain = {
    id: 'days', label: 'Days', unit: 'day', keys: ['2026-01-15'],
    fetch: async () => {
      reads++;
      throw new TypeError('Network request failed');
    },
  };
  const download = new HistoryDownload(scope, { origin: 'https://example.com', userId: 'one' }, () => [domain], async () => {});
  await download.start({ anchor: '2026-01-15', days: 1 });
  const before = reads;
  await download.resumeIfInterrupted();
  assert.ok(reads > before);
});
