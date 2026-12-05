import assert from 'node:assert/strict';
import { test } from 'node:test';
import { syncNowRunner } from '../src/core/sync/deadline.ts';

// #3906 step 4: a "Not everything uploaded" notice follows the outbox once the network is back.
const flush = async () => {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
};
function setup(views: { online: boolean }, outbox: { n: number }, extra?: { still: boolean }) {
  const v = { error: null as string | null, message: null as string | null };
  const listeners = new Set<() => void>();
  const api = {
    setBusy: () => {},
    setError: (e: string | null) => void (v.error = e),
    setMessage: (m: string | null) => void (v.message = m),
  };
  const start = async (board: import('../src/core/sync/deadline.ts').SyncBoard) => {
    board.watch((notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    });
    board.count('Workouts', () => (outbox.n > 0 ? `${outbox.n} changes not uploaded yet` : null));
    await board.step('Account views', async () => {
      if (!views.online || extra?.still) throw new Error('Could not update this view (no connection).');
    });
    return 'Sync finished. Any changes still waiting to upload remain saved on this phone.';
  };
  return { v, api, start, ping: () => listeners.forEach((fn) => fn()) };
}

test('offline notice clears when the outbox drains online and the view refreshes', async () => {
  const views = { online: false },
    outbox = { n: 2 };
  const { v, api, start, ping } = setup(views, outbox);
  await syncNowRunner(api)(start);
  assert.match(v.error ?? '', /Not everything uploaded\. Still waiting: Account views/);
  views.online = true;
  outbox.n = 0;
  ping();
  await flush();
  assert.equal(v.error, null);
  assert.match(v.message ?? '', /^Sync finished/);
});

test('a view that still fails stays listed after the drain; the drained one does not', async () => {
  const views = { online: true },
    outbox = { n: 1 };
  const { v, api, start, ping } = setup(views, outbox, { still: true });
  await syncNowRunner(api)(start);
  assert.match(v.error ?? '', /Workouts[\s\S]*Account views|Account views[\s\S]*Workouts/);
  outbox.n = 0;
  ping();
  await flush();
  assert.match(v.error ?? '', /Still waiting: Account views/);
  assert.doesNotMatch(v.error ?? '', /Workouts/);
});
