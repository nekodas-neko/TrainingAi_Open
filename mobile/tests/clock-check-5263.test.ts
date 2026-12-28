// #5263: the limit itself, and what else treats a wrong clock as something other than the network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isExpectedFailure, isNetworkFailure, looksRaw } from '../src/core/reporting/scrub.ts';
import { CLOCK_LIMIT_MS, CLOCK_MESSAGE, ClockError, isClockFarOff, RENEWAL_LIMITS } from '../src/core/sync/clock.ts';
import { HistoryDownload } from '../src/core/sync/HistoryDownload.ts';
import { RefreshPolicy } from '../src/core/sync/RefreshPolicy.ts';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { sqliteFixture } from './storage-fixture.ts';

test('more than twelve hours either way, from a real server date', () => {
  const server = Date.parse('2026-03-02T12:00:00Z');
  const headers = new Headers({ date: new Date(server).toUTCString() });
  const off = (ahead: number) => isClockFarOff(headers, server + ahead, server + ahead);
  assert.equal(CLOCK_LIMIT_MS, 12 * 3_600_000);
  assert.equal(off(CLOCK_LIMIT_MS), false);
  assert.equal(off(-CLOCK_LIMIT_MS), false);
  assert.equal(off(CLOCK_LIMIT_MS + 1000), true);
  assert.equal(off(-CLOCK_LIMIT_MS - 1000), true);
  assert.equal(isClockFarOff(new Headers(), 0, 0), false);
  const held = (ahead: number) => isClockFarOff(headers, server + ahead, server + ahead, RENEWAL_LIMITS);
  assert.equal(held(RENEWAL_LIMITS.ahead), false);
  assert.equal(held(RENEWAL_LIMITS.ahead + 1000), true);
  assert.equal(held(-365 * 86_400_000), false);
});

test('it is not a connection problem, a raw message or a fault to report', () => {
  const error = new ClockError();
  assert.equal(isNetworkFailure(error), false);
  assert.equal(looksRaw(error.message), false);
  assert.equal(isExpectedFailure(error), true);
});

test('a history download that stops on it says the date, not the connection', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const connection = { origin: 'https://example.com', userId: 'one' } as never;
  const download = new HistoryDownload(storage.account('https://example.com', 'one'), connection, () => [
    { id: 'days', label: 'Days', unit: 'day', keys: ['2026-03-01'], fetch: async () => { throw new ClockError(); } },
  ]);
  await download.start({ anchor: '2026-03-01', days: 1 });
  assert.equal(download.getSnapshot().status, 'failed');
  assert.equal(download.getSnapshot().error, CLOCK_MESSAGE);
});

test('a read that failed while the date was ahead is tried again once it is put right', () => {
  let now = 2 * 86_400_000;
  const policy = new RefreshPolicy(() => now);
  policy.failed();
  assert.equal(policy.shouldRefresh(), false);
  now = 86_400_000;
  assert.equal(policy.shouldRefresh(), true);
});
