import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classify, HistoryDownload, RetryLater, NoAnswer, type HistoryDomain } from '../src/core/sync/HistoryDownload.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { isLocalWriteFailure, noteWriteFailure } from '../src/core/storage/write-failure.ts';
import { sqliteFixture } from './storage-fixture.ts';

// A phone whose storage can be made to refuse writes of the downloaded days (a full disk), through the
// real storage layer. The download's own cursor row still saves, so the failure is the day's write.
async function phone(t: { after(fn: () => void): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const state = { full: false };
  const run = db.database.runAsync.bind(db.database);
  db.database.runAsync = async (sql, ...params) => {
    if (state.full && /^\s*INSERT/i.test(sql) && String(params[1]).startsWith('day:'))
      throw new Error('database or disk is full');
    return run(sql, ...params);
  };
  const storage = await createLocalStorage(db.database);
  return { scope: storage.account('https://example.com', 'one'), state };
}

// #4565 item 4: only a write this phone's storage refused is "could not save to this phone". Every
// other thrown value keeps the kind it had before, so a connection problem still resumes by itself.
test('classify: thrown value → kind', () => {
  const rows: [unknown, string][] = [
    [new TypeError('Network request failed'), 'offline'],
    [new Error('fetch failed: java.net.SocketException: Socket closed'), 'offline'],
    [Object.assign(new Error('x'), { name: 'TimeoutError' }), 'offline'],
    [Object.assign(new Error('x'), { name: 'AbortError' }), 'offline'],
    ['a thrown string', 'offline'],
    // Plain errors the request path really throws when the connection is the problem.
    [new Error('offline'), 'offline'],
    [new Error('Could not renew the session. Check the connection and retry.'), 'offline'],
    [new Error('Expected JSON from TrainingAi.'), 'offline'],
    [new Error('The network connection was lost.'), 'offline'],
    [new Error('The Internet connection appears to be offline.'), 'offline'],
    [new Error('Unable to resolve host "example.com": No address associated with hostname'), 'offline'],
    [new Error('unexpected end of stream'), 'offline'],
    [new Error('Sign in before contacting TrainingAi.'), 'offline'],
    [new Error('Training changes overlay this view; load it instead.'), 'offline'],
    // The words alone do not make it a storage failure: only the storage layer's own note does.
    [new Error('database or disk is full'), 'offline'],
    [noteWriteFailure(new Error('database or disk is full')), 'local'],
    [new ApiError(401), 'account'],
    [new ApiError(429), 'busy'],
    [new ApiError(500), 'unreadable'],
    [new RetryLater(), 'busy'],
    [new NoAnswer('no answer'), 'slow'],
  ];
  for (const [error, kind] of rows) assert.equal(classify(error), kind, String(error));
});

test('the storage layer notes a refused write, and only a write', async (t) => {
  const { scope, state } = await phone(t);
  await scope.set('day:2026-01-14', 'saved');
  state.full = true;
  const refused = await scope.set('day:2026-01-15', 'x').catch((error: unknown) => error);
  assert.ok(refused instanceof Error);
  assert.equal((refused as Error).message, 'database or disk is full', 'the error itself is unchanged');
  assert.equal(isLocalWriteFailure(refused), true);
  assert.ok(scope.setMany);
  const many = await scope.setMany([['day:2026-01-16', 'x']]).catch((error: unknown) => error);
  assert.equal(isLocalWriteFailure(many), true);
  // The storage keeps working after a refused write, and a read is never noted.
  assert.equal(await scope.get('day:2026-01-14'), 'saved');
  assert.equal(isLocalWriteFailure(new Error('database or disk is full')), false);
  assert.equal(isLocalWriteFailure(null), false);
  assert.equal(isLocalWriteFailure('database or disk is full'), false);
});

test('a full disk says it could not save, and the foreground does not retry it', async (t) => {
  const { scope, state } = await phone(t);
  let reads = 0;
  const domain: HistoryDomain = {
    id: 'days', label: 'Days', unit: 'day', keys: ['2026-01-15'],
    // As the real domains do: read the day, then save it on the phone.
    fetch: async (key) => {
      reads++;
      await scope.set(`day:${key}`, 'x');
    },
  };
  const download = new HistoryDownload(scope, { origin: 'https://example.com', userId: 'one' }, () => [domain], async () => {});
  state.full = true;
  await download.start({ anchor: '2026-01-15', days: 1 });
  assert.equal(download.getSnapshot().status, 'failed');
  assert.match(download.getSnapshot().error ?? '', /could not save to this phone.*Resume/i);
  assert.doesNotMatch(download.getSnapshot().error ?? '', /no connection/);
  const before = reads;
  await download.resumeIfInterrupted();
  await download.resumeIfInterrupted();
  assert.equal(reads, before, 'foreground returns do not retry a local write failure');
  // Space freed: the Resume button carries on and finishes.
  state.full = false;
  await download.resume();
  assert.ok(reads > before, 'the Resume button still tries again');
  assert.equal(download.getSnapshot().status, 'complete');
  assert.equal(await scope.get('day:2026-01-15'), 'x');
});

for (const [name, thrown] of [
  ['a request that never connected', () => new TypeError('Network request failed')],
  ['a session that could not be renewed', () => new Error('Could not renew the session. Check the connection and retry.')],
  ['a reply cut off part way', () => new Error('The network connection was lost.')],
] as const) {
  test(`${name} still reads "no connection" and is retried on a return to the foreground`, async (t) => {
    const { scope } = await phone(t);
    let reads = 0;
    const domain: HistoryDomain = {
      id: 'days', label: 'Days', unit: 'day', keys: ['2026-01-15'],
      fetch: async () => {
        reads++;
        throw thrown();
      },
    };
    const download = new HistoryDownload(scope, { origin: 'https://example.com', userId: 'one' }, () => [domain], async () => {});
    await download.start({ anchor: '2026-01-15', days: 1 });
    assert.match(download.getSnapshot().error ?? '', /no connection/);
    const before = reads;
    await download.resumeIfInterrupted();
    assert.ok(reads > before);
  });
}
