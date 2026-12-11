import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SYNC_NOW_SLOW } from '../src/core/sync/deadline.ts';
import { createSyncNowShared } from '../src/features/settings/data/sync-now-state.ts';
import { lastSyncedLine } from '../src/features/settings/data/data-sync-copy.ts';
import { formatDayAndTime } from '@trainingai/shared/date-utils';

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

test('clearResult leaves the text of a run that is still going', async () => {
  // A short "slow" limit, so the run has text on the screen while it is still going.
  const shared = createSyncNowShared({ slow: 5 });
  let release: (v: string) => void = () => {};
  const run = shared.run(() => new Promise<string>((resolve) => (release = resolve)));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(shared.getSnapshot().message, SYNC_NOW_SLOW);
  shared.clearResult();
  assert.equal(shared.getSnapshot().busy, true);
  assert.equal(shared.getSnapshot().message, SYNC_NOW_SLOW, 'the running text is not a past result');
  release('Sync finished.');
  await run;
  assert.equal(shared.getSnapshot().message, 'Sync finished.');
});

test('a run that left a step waiting has no finish time until that step clears', async () => {
  const shared = createSyncNowShared();
  let online = false;
  const before = Date.now();
  await shared.run(async (board) => {
    await board.step('Health', async () => {
      if (!online) throw new TypeError('Network request failed');
    });
    return 'Sync finished.';
  });
  assert.match(shared.getSnapshot().error ?? '', /Not everything uploaded/);
  assert.equal(shared.getSnapshot().finishedAt, null, 'nothing synced, so no "Last synced"');
  // The next run goes through: now there is a time.
  online = true;
  await shared.run(async (board) => {
    await board.step('Health', async () => {});
    return 'Sync finished.';
  });
  const at = shared.getSnapshot().finishedAt;
  assert.ok(at !== null && at >= before);
  assert.equal(shared.getSnapshot().error, null);
});

test('a later run that fails keeps the time of the last good one', async () => {
  const shared = createSyncNowShared();
  await shared.run(async () => 'Sync finished.');
  const at = shared.getSnapshot().finishedAt;
  assert.ok(at !== null);
  await shared.run(async (board) => {
    await board.step('Health', async () => {
      throw new TypeError('Network request failed');
    });
    return 'Sync finished.';
  });
  assert.equal(shared.getSnapshot().finishedAt, at);
});

test('a new account starts with no time', async () => {
  const shared = createSyncNowShared();
  shared.setAccount('a');
  await shared.run(async () => 'Sync finished.');
  shared.setAccount('b');
  assert.equal(shared.getSnapshot().finishedAt, null);
});

test('"Last synced" is written in the given time zone, not the machine\'s', () => {
  // 2026-06-10 23:30 UTC is the next morning in Brisbane and still the afternoon in Los Angeles.
  const at = Date.UTC(2026, 5, 10, 23, 30);
  const brisbane = lastSyncedLine(formatDayAndTime(at, 'Australia/Brisbane'));
  const losAngeles = lastSyncedLine(formatDayAndTime(at, 'America/Los_Angeles'));
  assert.match(brisbane, /^Last synced .*9:30/);
  assert.match(losAngeles, /^Last synced .*4:30/);
  assert.notEqual(brisbane, losAngeles);
});
