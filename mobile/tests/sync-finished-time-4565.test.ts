import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSyncNowShared } from '../src/features/settings/data/sync-now-state.ts';

// #4565 item 1: a finished run has a time, and its one-off text does not outlive the visit.
test('a finished run records when it finished', async () => {
  const shared = createSyncNowShared();
  assert.equal(shared.getSnapshot().finishedAt, null);
  const before = Date.now();
  await shared.run(async () => 'Sync finished. Any changes still waiting to upload remain saved on this phone.');
  const { finishedAt, message } = shared.getSnapshot();
  assert.ok(finishedAt !== null && finishedAt >= before);
  assert.match(message ?? '', /^Sync finished/);
});

test('clearResult drops the text but keeps the time', async () => {
  const shared = createSyncNowShared();
  await shared.run(async () => 'Sync finished.');
  const at = shared.getSnapshot().finishedAt;
  shared.clearResult();
  assert.equal(shared.getSnapshot().message, null);
  assert.equal(shared.getSnapshot().finishedAt, at);
});

test('clearResult leaves a run that is still going alone', async () => {
  const shared = createSyncNowShared();
  let release: (v: string) => void = () => {};
  const run = shared.run(() => new Promise<string>((resolve) => (release = resolve)));
  shared.clearResult();
  assert.equal(shared.getSnapshot().busy, true);
  release('Sync finished.');
  await run;
  assert.equal(shared.getSnapshot().message, 'Sync finished.');
});

test('a new account starts with no time', async () => {
  const shared = createSyncNowShared();
  shared.setAccount('a');
  await shared.run(async () => 'Sync finished.');
  shared.setAccount('b');
  assert.equal(shared.getSnapshot().finishedAt, null);
});
