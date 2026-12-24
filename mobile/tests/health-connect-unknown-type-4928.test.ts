import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HealthConnectPersistence } from '../src/features/health/data/health-connect-persistence.ts';
import { HealthConnectImportStore } from '../src/features/health/data/HealthConnectImportStore.ts';
import { phone, reading, start } from './fixtures/health-connect-phone-4928.ts';

// #4928: an import saved by a later build, holding a type this one has never heard of.

const at = new Date(start - 3_600_000).toISOString();
const unknown = (id: string) => ({
  id,
  type: 'MadeUpReading',
  sourcePackage: 'com.test.later',
  recordingMethod: 2,
  modifiedAt: at,
  start: at,
  end: at,
  value: 1,
});
const cached = (id: string) => ({ id, type: 'MadeUpReading', start: at, modifiedAt: at });

/** A working import, then the same one with the unknown type written into every place a type is saved. */
async function saved(change: (disk: any) => void) {
  const map = new Map<string, string>();
  const storage = {
    get: async (key: string) => map.get(key) ?? null,
    set: async (key: string, value: string) => void map.set(key, value),
    remove: async (key: string) => void map.delete(key),
  };
  const hc = phone();
  const posted: { records: { type: string }[] }[] = [];
  const connection = {
    origin: 'https://example.com',
    userId: 'account-one',
    timezone: 'Australia/Brisbane',
    get: async () => ({}),
    post: async (_path: string, body: any) => {
      if (body.rebuild)
        return { measurements: 0, nights: 0, days: 0, heartRate: 0, hrv: null, completedAt: at };
      posted.push(body);
      return { accepted: body.records.length, deleted: body.deleted.length };
    },
  };
  const reader = hc.reader;
  const open = async () => {
    const store = new HealthConnectImportStore(storage, connection, reader, () => {}, () => start);
    await store.initialize();
    return store;
  };
  const first = await open();
  await first.setEnabled(true);
  await first.run(true);
  const persistence = new HealthConnectPersistence(storage);
  const disk = (await persistence.read()) as any;
  change(disk);
  await persistence.write(disk);
  const disk2 = () => new HealthConnectPersistence(storage).read() as Promise<any>;
  return { hc, open, posted, disk: disk2 };
}

test('a saved record and batch of an unknown type are kept aside, its scan dropped, and the rest syncs', async () => {
  const f = await saved((disk) => {
    disk.records['made-up-1'] = cached('made-up-1');
    disk.queue.push({ records: [unknown('made-up-2')], deleted: [] });
    disk.blocked.push({ batch: { records: [unknown('made-up-3')], deleted: [] }, since: at });
    disk.scan = {
      types: ['MadeUpReading'], index: 0, pageToken: null, from: at, end: at,
      oldIds: [], seen: [], token: 'made-up-token',
    };
  });
  const store = await f.open();
  assert.equal(store.getSnapshot().error, null);
  f.hc.write(reading('steps-after', 'Steps', 100));
  await store.run(true);
  assert.equal(store.getSnapshot().error, null);
  assert.ok(f.posted.some((batch) => batch.records.some((row: any) => row.id === 'steps-after')));
  assert.ok(f.posted.every((batch) => batch.records.every((row) => row.type !== 'MadeUpReading')));
  // Still there after the writes of that run, and on the next open.
  await (await f.open()).run(true);
  const disk = await f.disk();
  assert.deepEqual(Object.keys(disk.aside.records), ['made-up-1']);
  assert.deepEqual(disk.aside.uploads.map((row: any) => row.id), ['made-up-2', 'made-up-3']);
  assert.notEqual(disk.scan?.token, 'made-up-token');
  assert.ok(!JSON.stringify(disk).includes('made-up-token'));
});

test('what was set aside goes back once the type is known', async () => {
  const f = await saved((disk) => {
    disk.aside = {
      records: {},
      uploads: [{ ...unknown('steps-aside'), type: 'Steps' }],
    };
  });
  const store = await f.open();
  await store.run(true);
  assert.ok(f.posted.some((batch) => batch.records.some((row: any) => row.id === 'steps-aside')));
  assert.deepEqual((await f.disk()).aside.uploads, []);
});

test('a scan set aside earlier does not come back with its old page token', async () => {
  const f = await saved((disk) => {
    disk.aside = {
      records: {},
      uploads: [],
      scans: [{
        types: ['Steps'], index: 0, pageToken: 'made-up-page', from: at, end: at,
        oldIds: [], seen: [], token: 'made-up-token',
      }],
    };
  });
  await f.open();
  assert.equal((await f.disk()).scan, null);
});

test('a half-shaped set-aside entry does not stop the import opening', async () => {
  for (const shape of [{}, 'made-up', null, { records: 'made-up', uploads: {} }]) {
    const f = await saved((disk) => {
      disk.aside = shape;
    });
    const store = await f.open();
    f.hc.write(reading('steps-after', 'Steps', 100));
    await store.run(true);
    assert.equal(store.getSnapshot().error, null, JSON.stringify(shape));
    assert.ok(f.posted.some((batch) => batch.records.some((row: any) => row.id === 'steps-after')));
  }
});

test('restored uploads are cut by size as well as count', async () => {
  const f = await saved((disk) => {
    disk.aside = {
      records: {},
      uploads: Array.from({ length: 100 }, (_, index) => ({
        ...unknown(`large-${index}`),
        type: 'HeartRate',
        value: undefined,
        points: Array.from({ length: 700 }, () => ({ at, bpm: 60 })),
      })),
    };
  });
  await (await f.open()).run(true);
  const large = f.posted.filter((batch: any) => batch.records.some((r: any) => r.id.startsWith('large-')));
  assert.equal(large.flatMap((batch) => batch.records).length, 100);
  for (const batch of large)
    assert.ok(Buffer.byteLength(JSON.stringify(batch.records)) <= 1.1 * 1024 * 1024);
});

test('what is set aside is written out of the old entries as the import opens', async () => {
  const f = await saved((disk) => {
    disk.records['made-up-1'] = cached('made-up-1');
    disk.queue.push({ records: [unknown('made-up-2')], deleted: [] });
  });
  await f.open();
  const disk = await f.disk();
  assert.equal(disk.records['made-up-1'], undefined);
  assert.ok(!JSON.stringify(disk.queue).includes('made-up-2'));
  assert.deepEqual(Object.keys(disk.aside.records), ['made-up-1']);
  assert.deepEqual(disk.aside.uploads.map((row: any) => row.id), ['made-up-2']);
});

test('a restored cached record does not write over a newer one', async () => {
  const f = await saved((disk) => {
    const entry = { id: 'steps-1', type: 'Steps', start: at, modifiedAt: at };
    disk.records['steps-1'] = entry;
    disk.aside = {
      records: { 'steps-1': { ...entry, modifiedAt: '2020-01-01T00:00:00.000Z' } },
      uploads: [],
    };
  });
  await f.open();
  assert.equal((await f.disk()).records['steps-1'].modifiedAt, at);
});
