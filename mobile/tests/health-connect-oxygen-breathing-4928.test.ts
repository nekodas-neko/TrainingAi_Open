import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeHealthConnectRecord } from '../src/integrations/health-connect/records.ts';
import { newer, older, phone, reading } from './fixtures/health-connect-phone-4928.ts';
import { RUN_STILL_READING } from '../src/features/health/data/HealthConnectImportStore.ts';

// #4928: the phone reads blood oxygen and breathing rate, and only for a server that takes them.

const all = [...older, ...newer];
const isNewer = (type: string) => (newer as string[]).includes(type);

/** The ids waiting in `blocked` for a server that takes their type. */
const setAside = async (me: { disk: () => Promise<any> }) =>
  ((await me.disk()).blocked as { batch: { records: { id: string }[] } }[])
    .flatMap((entry) => entry.batch.records.map((row) => row.id))
    .sort();

/** A phone switched on with every permission, two apps' readings on one day, and one step record. */
async function setUp(server: 'old' | 'new') {
  const hc = phone();
  hc.server(server);
  hc.grant(all);
  hc.write(reading('steps-1', 'Steps', 900));
  hc.write(reading('oxygen-watch', 'OxygenSaturation', 96));
  hc.write(reading('oxygen-band', 'OxygenSaturation', 95, 'com.test.band'));
  hc.write(reading('breath-watch', 'RespiratoryRate', 14));
  const me = hc.account();
  const store = await me.open();
  await store.setEnabled(true);
  await store.run(true);
  return { hc, me, store };
}

test('the library fields `percentage` and `rate` become the value the server takes', () => {
  const metadata = { id: 'r', dataOrigin: 'com.test.watch', lastModifiedTime: '2026-11-20T01:00:00Z', recordingMethod: 2 };
  const time = '2026-11-20T00:00:00Z';
  assert.equal(normalizeHealthConnectRecord({ metadata, time, percentage: 96.5 }, 'OxygenSaturation')?.value, 96.5);
  assert.equal(normalizeHealthConnectRecord({ metadata, time, rate: 14.2, recordType: 'RespiratoryRate' })?.value, 14.2);
});

test('an old server: the newer types are never read, queued or sent', async () => {
  const { hc, me, store } = await setUp('old');
  assert.deepEqual(hc.read.filter(isNewer), []);
  assert.deepEqual([...hc.stored], ['steps-1']);
  assert.equal(store.getSnapshot().pending, 0);
  assert.equal(store.getSnapshot().skipped, 0);
  assert.equal(store.getSnapshot().error, null);
  assert.deepEqual((await me.disk()).serverTypes, []);
});

test('a new server: both apps’ readings are read once, over the days of the first read', async () => {
  const { hc, store } = await setUp('new');
  for (const id of ['steps-1', 'oxygen-watch', 'oxygen-band', 'breath-watch']) assert.equal(hc.times(id), 1, id);
  hc.advance();
  await store.run(true);
  for (const id of ['steps-1', 'oxygen-watch', 'oxygen-band', 'breath-watch']) assert.equal(hc.times(id), 1, id);
});

test('a token made before the two types: they get their own first read, nothing is sent again', async () => {
  const { hc, me, store } = await setUp('old');
  const token = (await me.disk()).token;
  hc.server('new');
  hc.advance();
  // Nothing new to upload: the phone has to ask to hear of the change.
  await store.run(true);
  for (const id of ['oxygen-watch', 'oxygen-band', 'breath-watch']) assert.equal(hc.times(id), 1, id);
  assert.equal(hc.times('steps-1'), 1);
  assert.equal((await me.disk()).token, token, 'the older types keep their token');
  hc.write(reading('oxygen-later', 'OxygenSaturation', 97));
  hc.advance();
  await store.run(true);
  assert.equal(hc.times('oxygen-later'), 1);
});

test('a restart between the answer and the next run keeps the answer, offline too', async () => {
  const { hc, me } = await setUp('new');
  hc.write(reading('oxygen-offline', 'OxygenSaturation', 97));
  hc.offline(true);
  hc.advance();
  const restarted = await me.open();
  await restarted.run(true);
  assert.ok(restarted.getSnapshot().pending > 0, 'queued with no connection');
  hc.offline(false);
  hc.advance();
  await (await me.open()).run(true);
  assert.equal(hc.times('oxygen-offline'), 1);
});

test('a server that goes back: the newer types wait, everything else goes on, then they are sent once', async () => {
  const { hc, me, store } = await setUp('new');
  hc.server('old');
  hc.write(reading('oxygen-rollback', 'OxygenSaturation', 94));
  hc.write(reading('steps-2', 'Steps', 300));
  hc.advance();
  await store.run(true);
  hc.write(reading('steps-3', 'Steps', 400));
  hc.write(reading('oxygen-while-back', 'OxygenSaturation', 98));
  hc.advance();
  await store.run(true);
  assert.equal(hc.times('steps-2'), 1);
  assert.equal(hc.times('steps-3'), 1);
  assert.equal(hc.times('oxygen-rollback'), 0);
  const state = store.getSnapshot();
  assert.equal(state.skipped, 0, 'waiting, not thrown away');
  assert.equal(state.pending, 0, 'the queue is not stuck');
  assert.equal(state.error, null);
  assert.deepEqual(state.held, {}, 'nothing is reported as a permission turned off');
  // Long past the 30 days a revoked permission is waited for.
  hc.server('new');
  hc.advance(40 * 86_400_000);
  hc.write(reading('steps-4', 'Steps', 500));
  await (await me.open()).run(true);
  assert.equal(hc.times('oxygen-rollback'), 1);
  assert.equal(hc.times('oxygen-while-back'), 1);
  assert.equal(hc.times('oxygen-watch'), 1);
});

test('refusing one or both leaves the rest working, and nothing asks again by itself', async () => {
  const hc = phone();
  hc.server('new');
  hc.grant([]);
  hc.grantOnRequest([...older, 'RespiratoryRate']);
  hc.write(reading('steps-1', 'Steps', 900));
  hc.write(reading('oxygen-1', 'OxygenSaturation', 96));
  hc.write(reading('breath-1', 'RespiratoryRate', 14));
  const store = await hc.account().open();
  await store.setEnabled(true);
  await store.run(true);
  hc.advance();
  await store.run(true);
  assert.equal(hc.asked.length, 1);
  assert.equal(hc.times('steps-1'), 1);
  assert.equal(hc.times('breath-1'), 1);
  assert.equal(hc.times('oxygen-1'), 0);
  assert.equal(store.getSnapshot().error, null);
  assert.equal(store.getSnapshot().needsPermission, false);
});

test('someone who gave access earlier is not asked for the two, and allowing them later sends nothing twice', async () => {
  const hc = phone();
  hc.server('new');
  hc.write(reading('steps-1', 'Steps', 900));
  hc.write(reading('oxygen-1', 'OxygenSaturation', 96));
  const store = await hc.account().open();
  await store.setEnabled(true);
  await store.run(true);
  assert.deepEqual(hc.asked, []);
  assert.equal(hc.times('oxygen-1'), 0);
  // Turned on in Health Connect's own settings.
  hc.grant(all);
  hc.advance();
  await store.run(true);
  assert.equal(hc.times('oxygen-1'), 1);
  assert.equal(hc.times('steps-1'), 1);
});

test('permission taken away later: the other types go on; given back, nothing is sent twice', async () => {
  const { hc, store } = await setUp('new');
  hc.grant(older);
  hc.write(reading('steps-2', 'Steps', 300));
  hc.advance();
  await store.run(true);
  assert.equal(hc.times('steps-2'), 1);
  assert.equal(store.getSnapshot().error, null);
  hc.grant(all);
  hc.write(reading('oxygen-after', 'OxygenSaturation', 97));
  hc.advance();
  await store.run(true);
  assert.equal(hc.times('oxygen-after'), 1);
  assert.equal(hc.times('oxygen-watch'), 1);
});

test('a record deleted in Health Connect is deleted on the server', async () => {
  const { hc, store } = await setUp('new');
  assert.ok(hc.stored.has('oxygen-band'));
  hc.delete('oxygen-band');
  hc.advance();
  await store.run(true);
  assert.ok(!hc.stored.has('oxygen-band'));
  assert.ok(hc.stored.has('oxygen-watch'));
});

test('another account hears its own answer and sends its own queue', async () => {
  const { hc } = await setUp('new');
  hc.write(reading('oxygen-queued', 'OxygenSaturation', 97));
  hc.offline(true);
  hc.advance();
  await (await hc.account().open()).run(true);
  hc.offline(false);
  hc.server('old');
  hc.read.length = 0;
  const other = hc.account('account-two');
  const store = await other.open();
  await store.setEnabled(true);
  await store.run(true);
  assert.deepEqual(hc.read.filter(isNewer), []);
  assert.deepEqual((await other.disk()).serverTypes, []);
  assert.equal(hc.sent.filter((batch) => batch.user === 'account-two' && batch.ids.includes('oxygen-queued')).length, 0);
});

// The server goes back and only a blood oxygen reading is left to send: read after it, or queued before.
for (const [name, queuedBefore] of [['arrives after', false], ['was queued before', true]] as const)
  test(`a reading that ${name} a rollback does not ask for permissions back`, async () => {
    const { hc, me, store } = await setUp('new');
    if (queuedBefore) {
      hc.write(reading('oxygen-rollback', 'OxygenSaturation', 94));
      hc.offline(true);
      hc.advance();
      await store.run(true);
      hc.offline(false);
      hc.server('old');
    } else {
      hc.server('old');
      hc.write(reading('oxygen-rollback', 'OxygenSaturation', 94));
    }
    hc.advance();
    await store.run(true);
    assert.equal(store.getSnapshot().error, null);
    hc.advance();
    await (await me.open()).run(true);
    assert.equal(store.getSnapshot().error, null);
    assert.deepEqual(await setAside(me), ['oxygen-rollback']);
    assert.equal(hc.times('oxygen-rollback'), 0);
    hc.server('new');
    for (let run = 0; run < 2; run++) {
      hc.advance();
      await (await me.open()).run(true);
    }
    assert.equal(hc.times('oxygen-rollback'), 1);
    assert.deepEqual(await setAside(me), []);
  });

test('a second batch still queued when the rollback is heard is set aside before it is posted', async () => {
  const { hc, me, store } = await setUp('new');
  // More than one upload's worth, so two batches are queued.
  const ids = Array.from({ length: 101 }, (_, i) => `oxygen-many-${String(i).padStart(3, '0')}`);
  for (const id of ids) hc.write(reading(id, 'OxygenSaturation', 94));
  hc.offline(true);
  hc.advance();
  await store.run(true);
  hc.offline(false);
  hc.server('old');
  hc.advance();
  await store.run(true);
  assert.deepEqual(await setAside(me), ids);
  assert.equal(store.getSnapshot().pending, 0);
  assert.equal(store.getSnapshot().skipped, 0);
  hc.server('new');
  for (let run = 0; run < 2; run++) {
    hc.advance();
    await store.run(true);
  }
  assert.ok(ids.every((id) => hc.times(id) === 1));
});

test('with only the older permissions a failing rebuild is posted no more often than before', async () => {
  const hc = phone();
  hc.server('new');
  hc.write(reading('steps-1', 'Steps', 900));
  const store = await hc.account().open();
  hc.failRebuild(true);
  await store.setEnabled(true);
  await store.run(true);
  const before = hc.rebuilds();
  hc.advance();
  await store.run(true);
  // Twice, as before the newer types: the queued one first, then again after the changes page.
  assert.equal(hc.rebuilds() - before, 2);
});

test('a newer type that fails every run does not stop the older types’ rebuild, and is reported', async () => {
  const hc = phone();
  hc.server('new');
  hc.grant(all);
  hc.failReads('OxygenSaturation');
  hc.write(reading('steps-1', 'Steps', 900));
  const store = await hc.account().open();
  await store.setEnabled(true);
  for (let run = 1; run <= 2; run++) {
    hc.write(reading(`steps-run-${run}`, 'Steps', 100));
    hc.advance();
    const before = hc.rebuilds();
    await store.run(true);
    assert.equal(hc.times(`steps-run-${run}`), 1);
    assert.ok(hc.rebuilds() > before, `run ${run} rebuilds`);
    assert.match(store.getSnapshot().error ?? '', /This type cannot be read/);
  }
});

test('a reading held for its permission waits for the server instead once the permission is back', async () => {
  const { hc, me, store } = await setUp('new');
  hc.write(reading('oxygen-held', 'OxygenSaturation', 94));
  hc.offline(true);
  hc.advance();
  await store.run(true);
  hc.offline(false);
  hc.grant(older);
  hc.advance();
  await store.run(true);
  // The server goes back, heard from a step upload, and then the permission returns.
  hc.server('old');
  hc.write(reading('steps-2', 'Steps', 300));
  hc.advance();
  await store.run(true);
  hc.grant(all);
  hc.advance();
  await store.run(true);
  assert.equal(store.getSnapshot().error, null);
  assert.deepEqual(store.getSnapshot().held, {});
  // Past the 30 days a revoked permission is waited for.
  hc.advance(40 * 86_400_000);
  await store.run(true);
  assert.equal(store.getSnapshot().skipped, 0);
  assert.deepEqual(await setAside(me), ['oxygen-held']);
  hc.server('new');
  for (let run = 0; run < 2; run++) {
    hc.advance();
    await store.run(true);
  }
  assert.equal(hc.times('oxygen-held'), 1);
});

test('the run limit inside a newer type ends the run there', async () => {
  const { hc, store } = await setUp('new');
  const changes = hc.reader.changes;
  const tried: string[] = [];
  hc.reader.changes = async (types, token) => {
    tried.push(...types);
    if (types.includes('OxygenSaturation')) throw new Error(RUN_STILL_READING);
    return changes(types, token);
  };
  hc.grant(all);
  hc.advance();
  await store.run(true);
  assert.equal(store.getSnapshot().error, RUN_STILL_READING);
  assert.ok(tried.includes('OxygenSaturation'));
  assert.ok(!tried.includes('RespiratoryRate'));
});

test('a held reading is sent in the run that releases it, even when its type cannot be read', async () => {
  const { hc, store } = await setUp('new');
  hc.grant([...older, 'OxygenSaturation']);
  hc.write(reading('oxygen-released', 'OxygenSaturation', 94));
  hc.offline(true);
  hc.advance();
  await store.run(true);
  hc.server('old');
  hc.offline(false);
  hc.advance();
  await store.run(true);
  assert.equal(hc.times('oxygen-released'), 0);
  // The token is lost with the read, so only the flush after the release can send it.
  hc.reader.changes = ((changes) => async (types, token) => {
    if (types.includes('OxygenSaturation')) throw new Error('This type cannot be read');
    return changes(types, token);
  })(hc.reader.changes);
  hc.failReads('OxygenSaturation');
  hc.server('new');
  hc.advance();
  await store.run(true);
  assert.equal(hc.times('oxygen-released'), 1);
});
