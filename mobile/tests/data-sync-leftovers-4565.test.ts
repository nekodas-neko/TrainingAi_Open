import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectivity, RECONNECT_MIN_GAP_MS } from '../src/core/sync/Connectivity.ts';
import { SyncBoard, syncNowRunner, waitingText } from '../src/core/sync/deadline.ts';
import { createSyncNowShared } from '../src/features/settings/data/sync-now-state.ts';
import { plainFailure } from '../src/features/settings/data/data-sync-failures.ts';
import { ApiError } from '../src/features/account/api/client.ts';

// #4565, the leftovers the phone check found (12 Dec).
const flush = async () => {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
};
const down = () => new TypeError('Network request failed');
let clock = Date.now();
const realNow = Date.now;
Date.now = () => clock;
test.after(() => {
  Date.now = realNow;
});
const OFFLINE_VIEW = 'Could not update this view. Showing saved data. (no connection)';

function offlineRun() {
  const view = { error: null as string | null, message: null as string | null, finished: 0 };
  const api = {
    setBusy: () => {},
    setError: (e: string | null) => void (view.error = e),
    setMessage: (m: string | null) => void (view.message = m),
    setFinishedAt: () => void view.finished++,
  };
  const net = { online: false };
  let reads = 0;
  const start = async (board: import('../src/core/sync/deadline.ts').SyncBoard) => {
    board.count('Workouts', () => null);
    await board.step('Account views', async () => {
      reads++;
      if (!net.online) throw new Error(OFFLINE_VIEW);
    });
    return 'Sync finished. Any changes still waiting to upload remain saved on this phone.';
  };
  return { view, api, net, start, reads: () => reads };
}

test('an offline result clears by itself when the connection comes back', async () => {
  const { view, api, net, start, reads } = offlineRun();
  const run = syncNowRunner(api);
  await run(start);
  assert.match(view.error ?? '', /Not everything/);
  assert.equal(view.finished, 0, 'no "Last synced" time for a run that did not finish');
  net.online = true;
  clock += RECONNECT_MIN_GAP_MS;
  connectivity.failed(down());
  connectivity.reached();
  await flush();
  assert.equal(view.error, null, 'the notice is gone');
  assert.match(view.message ?? '', /^Sync finished/);
  assert.equal(reads(), 2, 'the failed view was read once more, not repeatedly');
  assert.equal(view.finished, 1, 'and the finish time is set when it clears');
  run.dispose();
});

test('it keeps following while the views still fail online, and stops reading when told', async () => {
  const { view, api, net, start, reads } = offlineRun();
  const run = syncNowRunner(api);
  await run(start);
  clock += RECONNECT_MIN_GAP_MS;
  connectivity.failed(down());
  connectivity.reached(); // back, but the view still fails
  await flush();
  assert.match(view.error ?? '', /Account views/);
  net.online = true;
  clock += RECONNECT_MIN_GAP_MS;
  connectivity.failed(down());
  connectivity.reached();
  await flush();
  assert.equal(view.error, null);
  const before = reads();
  clock += RECONNECT_MIN_GAP_MS;
  connectivity.failed(down());
  connectivity.reached();
  await flush();
  assert.equal(reads(), before, 'once cleared, a later return reads nothing');
  run.dispose();
});

test('the shared Sync now state clears on a return after the screen was left', async () => {
  const shared = createSyncNowShared();
  shared.setAccount('one');
  const { net, start } = offlineRun();
  await shared.run(start);
  assert.match(shared.getSnapshot().error ?? '', /Not everything/);
  shared.clearResult(); // leaving and re-entering Data & Sync
  net.online = true;
  clock += RECONNECT_MIN_GAP_MS;
  connectivity.failed(down());
  connectivity.reached();
  await flush();
  assert.equal(shared.getSnapshot().error, null);
  assert.ok(shared.getSnapshot().finishedAt !== null);
});

test('the reason reads as one plain sentence, not lower-case fragments', async () => {
  const { view, api, start } = offlineRun();
  const run = syncNowRunner(api);
  await run(start);
  assert.equal(
    view.error,
    'Not everything is up to date. Still waiting: Account views (no connection). Your saved data is kept, and this updates on its own.',
  );
  run.dispose();
});

test('with changes queued the sentence still says uploaded; with none it does not', () => {
  const rows = [{ label: 'Workouts', reason: '2 changes not uploaded yet' }];
  assert.match(waitingText(rows, true), /^Not everything uploaded\. Still waiting: Workouts \(2 changes not uploaded yet\)\. It is saved on this phone and uploads on its own\.$/);
  assert.match(waitingText(rows, false), /^Not everything is up to date\./);
});

test('a failed export names the reason, never the server host', () => {
  const raw = new Error(
    'fetch failed: java.net.UnknownHostException: Unable to resolve host "example-host.up.railway.app": No address associated with hostname',
  );
  const text = plainFailure(raw, 'Could not export your data.');
  assert.equal(text, 'No connection. Check your connection and try again.');
  assert.doesNotMatch(text, /railway|example|java|host/i);
});

test('other raw failures become words too; our own sentences pass through', () => {
  const fallback = 'Could not export your data.';
  assert.equal(plainFailure(new Error('Sign in again to export your account.'), fallback), 'Sign in again to export your account.');
  assert.equal(plainFailure(new Error('request to https://example-host.up.railway.app/api/x failed'), fallback), fallback);
  assert.equal(plainFailure(new Error('SQLiteException: disk I/O\n    at run (x.js:1)'), fallback), fallback);
  assert.equal(plainFailure('weird', fallback), fallback);
  const timedOut = Object.assign(new Error('The request timed out.'), { name: 'TimeoutError' });
  assert.match(plainFailure(timedOut, fallback), /too slow/);
  assert.match(plainFailure(new ApiError(503, 'x'), fallback), /HTTP 503/);
});

test('a run with an upload queued still says "uploaded" (nothingQueued is not always true)', async () => {
  const view = { error: null as string | null };
  const run = syncNowRunner({
    setBusy: () => {},
    setError: (e) => void (view.error = e),
    setMessage: () => {},
    setFinishedAt: () => {},
  });
  await run(async (board) => {
    board.count('Workouts', () => '2 changes not uploaded yet');
    await board.step('Account views', async () => {
      throw new Error(OFFLINE_VIEW);
    });
    return 'Sync finished.';
  });
  assert.match(view.error ?? '', /^Not everything uploaded\./);
  assert.doesNotMatch(view.error ?? '', /up to date/);
  run.dispose();
});

test('a store that reports a count of zero is nothing queued; one with a pending change is not', () => {
  const nothing = new SyncBoard();
  assert.equal(nothing.nothingQueued(), false, 'no store has reported: unknown, not "nothing"');
  nothing.count('Workouts', () => null);
  assert.equal(nothing.nothingQueued(), true);
  const some = new SyncBoard();
  some.count('Workouts', () => '1 change not uploaded yet');
  assert.equal(some.nothingQueued(), false);
});
