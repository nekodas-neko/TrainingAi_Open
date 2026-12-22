import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HealthConnectImportStore } from '../src/features/health/data/HealthConnectImportStore.ts';
import { importStatusLines } from '../src/features/health/data/device-import.ts';
import { pendingChanges } from '../src/features/settings/data/device-uploads.ts';

// #4566: the Health Connect card says what the import left out and what waits on a permission.

test('nothing left out and nothing held: no lines', () => {
  assert.deepEqual(importStatusLines({ skippedFirstHand: {}, held: {} }), []);
  assert.deepEqual(importStatusLines({ skippedFirstHand: { sleep: 0 }, held: { Steps: 0 } }), []);
});

test('left out on purpose, summed over types, singular and five digits', () => {
  assert.deepEqual(importStatusLines({ skippedFirstHand: { SleepSession: 1 } }), [
    'Left out 1 record already coming from a connected source',
  ]);
  assert.deepEqual(importStatusLines({ skippedFirstHand: { SleepSession: 3, Steps: 12_342 } }), [
    'Left out 12,345 records already coming from a connected source',
  ]);
});

test('held for a permission: one type, three types, five types, most records first', () => {
  assert.deepEqual(importStatusLines({ held: { HeartRate: 12 } }), [
    'Not imported: heart rate (permission off). 12 records waiting',
  ]);
  assert.deepEqual(importStatusLines({ held: { Steps: 1, HeartRate: 9, SleepSession: 4 } }), [
    'Not imported: heart rate, sleep, steps (permission off). 14 records waiting',
  ]);
  assert.deepEqual(
    importStatusLines({
      held: { Steps: 1, HeartRate: 12_000, SleepSession: 300, Weight: 40, ExerciseSession: 5 },
    }),
    ['Not imported: heart rate, sleep, weight and 2 more (permission off). 12,346 records waiting'],
  );
  assert.deepEqual(importStatusLines({ held: { Weight: 1 } }), [
    'Not imported: weight (permission off). 1 record waiting',
  ]);
});

test('both lines, left out first', () => {
  assert.deepEqual(importStatusLines({ skippedFirstHand: { Steps: 3 }, held: { HeartRate: 2 } }), [
    'Left out 3 records already coming from a connected source',
    'Not imported: heart rate (permission off). 2 records waiting',
  ]);
});

test('a state from an older saved blob without the fields gives no lines and does not throw', () => {
  assert.deepEqual(importStatusLines({}), []);
  assert.deepEqual(importStatusLines(null), []);
  assert.deepEqual(importStatusLines(undefined), []);
  assert.deepEqual(importStatusLines({ held: undefined, skippedFirstHand: undefined }), []);
});

function seeded(blocked: unknown[]) {
  const saved = new Map<string, string>();
  const storage = {
    get: async (key: string) => saved.get(key) ?? null,
    set: async (key: string, value: string) => void saved.set(key, value),
    remove: async (key: string) => void saved.delete(key),
  };
  const at = '2026-11-20T05:00:00.000Z';
  const end = '2026-11-20T05:01:00.000Z';
  const base = { sourcePackage: 'com.test.watch', recordingMethod: 2, modifiedAt: end, start: at, end };
  const rec = (id: string, type: string) =>
    type === 'HeartRate'
      ? { ...base, id, type, points: [{ at, bpm: 60 }] }
      : { ...base, id, type, stages: [{ start: at, end, kind: 'light' }] };
  saved.set(
    'health-connect-import.v1',
    JSON.stringify({
      origin: 'https://example.com',
      userId: 'account-one',
      enabled: true,
      from: at,
      records: {},
      queue: [],
      token: 'token-1',
      blocked,
      permissionKey: 'Steps',
      scan: null,
      needsRebuild: false,
      skipped: 0,
      completed: null,
    }),
  );
  return { storage, rec, at };
}

test('the store publishes held records per type and does not count them as waiting to upload (#3906)', async () => {
  const f = seeded([]);
  const held = [
    {
      batch: {
        records: [f.rec('a', 'HeartRate'), f.rec('b', 'HeartRate'), f.rec('c', 'SleepSession')],
        deleted: [],
      },
      since: f.at,
    },
  ];
  const g = seeded(held);
  const connection = {
    origin: 'https://example.com',
    userId: 'account-one',
    timezone: 'Australia/Brisbane',
    get: async () => ({}),
    post: async () => ({}),
  };
  const reader = {
    permissions: async () => ['Steps'],
    history: async () => ({ records: [], pageToken: null, skipped: 0 }),
    changes: async () => ({ records: [], deleted: [], token: 't', expired: false, more: false, skipped: 0 }),
  };
  const store = new HealthConnectImportStore(g.storage, connection, reader as never);
  await store.initialize();
  const state = store.getSnapshot();
  assert.deepEqual((state as { held?: unknown }).held, { HeartRate: 2, SleepSession: 1 });
  assert.equal(state.pending, 0, 'held records are not a change waiting to upload');
  assert.equal(
    pendingChanges({
      health: { operations: [] },
      home: { operations: [] },
      nutrition: { operations: [], http: [] },
      training: { operations: [] },
      journal: { data: { workouts: [] } },
      imported: { pending: state.pending },
      activities: { pending: 0 },
      history: { operations: [] },
      devices: { strapSamples: 0, scaleReadings: 0 },
    }),
    0,
    'Sync now never reports "still waiting" for records only a permission can release',
  );
});

test('both screens show the lines as muted captions from the one helper', async () => {
  const { readFileSync } = await import('node:fs');
  for (const [file, arg] of [
    ['../src/features/health/screens/DataScreen.tsx', 'imported'],
    ['../src/features/settings/screens/DataSyncScreen.tsx', 'health'],
  ] as const) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.match(source, new RegExp(`importStatusLines\\(${arg}\\)\\.map`), file);
  }
});
