// #4727: readings held only in memory are not lost silently when the outbox is rebuilt; one
// corrupt value is kept and reported once; the healthy first sync does not save twice.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScaleSession } from '../src/features/devices/scale/ScaleSession.ts';
import { StrapSession } from '../src/features/devices/strap/StrapSession.ts';
import { ScaleOutbox, type ScaleReading } from '../src/features/devices/scale/ScaleOutbox.ts';
import { HrOutbox } from '../src/features/devices/strap/HrOutbox.ts';
import { loadSavedQueue } from '../src/core/sync/safe-queue-load.ts';
import { errorReporter } from '../src/core/reporting/index.ts';
import { lostNote } from '../src/features/settings/data/device-uploads.ts';
import { z } from 'zod';
import type { ScopedStorage } from '../src/core/storage/LocalStorage.ts';

function memoryStorage(seed: Record<string, string> = {}) {
  const values = new Map(Object.entries(seed));
  const storage: ScopedStorage & { values: Map<string, string>; failReads: boolean; sets: number } = {
    values,
    failReads: false,
    sets: 0,
    get: async (key) => {
      if (storage.failReads) throw new Error('database is locked');
      return values.get(key) ?? null;
    },
    set: async (key, value) => {
      storage.sets++;
      values.set(key, value);
    },
    remove: async (key) => void values.delete(key),
    keys: async (prefix) => [...values.keys()].filter((k) => k.startsWith(prefix)),
  };
  return storage;
}
const instant = { wait: async () => {} };
const conn = (userId: string) => ({
  origin: 'https://example.test',
  userId,
  post: async () => ({ status: 'confirmed' }),
});
const reading = (n: number): ScaleReading => ({
  rawHex: `aa${n}`,
  weightKg: 60 + n,
  impedanceOhmsA: 500,
  impedanceOhmsB: 500,
  measuredAt: `2026-10-2${n}T01:00:00.000Z`,
});
const stub = { available: false } as never;
const reports = () => {
  const seen: string[] = [];
  const original = errorReporter.report.bind(errorReporter);
  errorReporter.report = ((error: unknown) => void seen.push(String((error as Error).message))) as never;
  return { seen, restore: () => void (errorReporter.report = original) };
};

async function unreadableScale(userId = 'u1') {
  const storage = memoryStorage();
  storage.failReads = true;
  const outbox = new ScaleOutbox(storage, conn(userId), undefined, instant);
  await outbox.append(reading(1));
  await outbox.append(reading(2));
  return { storage, outbox };
}

test('scale: sign-out with held readings reports once and says how many were lost', async () => {
  const r = reports();
  try {
    const session = new ScaleSession({ ble: stub, storage: memoryStorage() });
    const { storage, outbox } = await unreadableScale();
    session.setOutbox(outbox);
    assert.equal(outbox.unsaved(), 2);
    session.setOutbox(null);
    assert.equal(session.getSnapshot().lost, 2);
    assert.equal(r.seen.filter((m) => m.includes('dropped')).length, 1);
    assert.equal(storage.values.size, 0, 'nothing was written');
    assert.equal(lostNote(2, 0), '2 weigh-ins could not be saved on this phone.');
    session.dismissLost();
    assert.equal(session.getSnapshot().lost, 0);
  } finally {
    r.restore();
  }
});

test('scale: an account switch with held readings never files them under the new account', async () => {
  const r = reports();
  try {
    const session = new ScaleSession({ ble: stub, storage: memoryStorage() });
    const { outbox } = await unreadableScale('u1');
    session.setOutbox(outbox);
    const next = new ScaleOutbox(memoryStorage(), conn('u2'), undefined, instant);
    session.setOutbox(next);
    await next.sync();
    assert.equal(session.getSnapshot().lost, 2);
    assert.equal(next.pending(), 0);
    assert.equal(r.seen.filter((m) => m.includes('dropped')).length, 1);
  } finally {
    r.restore();
  }
});

test('scale: a healthy outbox swapped out reports nothing', async () => {
  const r = reports();
  try {
    const session = new ScaleSession({ ble: stub, storage: memoryStorage() });
    session.setOutbox(new ScaleOutbox(memoryStorage(), conn('u1'), undefined, instant));
    session.setOutbox(null);
    assert.equal(session.getSnapshot().lost, 0);
    assert.equal(r.seen.filter((m) => m.includes('dropped')).length, 0);
  } finally {
    r.restore();
  }
});

test('strap: sign-out with held samples reports once and counts them', async () => {
  const r = reports();
  try {
    const session = new StrapSession({ ble: stub, storage: memoryStorage(), notifyLowBattery: async () => {} });
    const storage = memoryStorage();
    storage.failReads = true;
    const outbox = new HrOutbox(storage, conn('u1'), undefined, instant);
    await outbox.append([{ at: 1, bpm: 100, rr: [] }, { at: 2, bpm: 101, rr: [] }]);
    session.setOutbox(outbox);
    session.setOutbox(null);
    assert.equal(session.getSnapshot().lost, 2);
    assert.equal(r.seen.filter((m) => m.includes('dropped')).length, 1);
    assert.equal(lostNote(0, 2), '2 heart-rate samples could not be saved on this phone.');
    session.dismissLost();
    assert.equal(session.getSnapshot().lost, 0);
  } finally {
    r.restore();
  }
});

const schema = z.object({ version: z.literal(1) });
test('one corrupt value seen twice gives one copy and one report', async () => {
  const r = reports();
  try {
    const storage = memoryStorage({ q: 'bad' });
    assert.equal(await loadSavedQueue(storage, 'q', schema, instant), null);
    assert.equal(storage.values.get('q'), '', 'a clean empty queue replaces it');
    storage.values.set('q', 'bad');
    await loadSavedQueue(storage, 'q', schema, { ...instant, now: () => 2 });
    assert.deepEqual([...storage.values.keys()].filter((k) => k.includes('corrupt')), ['q.corrupt']);
    assert.equal(r.seen.filter((m) => m.includes('kept under')).length, 1);
  } finally {
    r.restore();
  }
});

test('a different corrupt value gets a second copy and a second report; copies are never removed', async () => {
  const r = reports();
  try {
    const storage = memoryStorage({ q: 'bad' });
    await loadSavedQueue(storage, 'q', schema, instant);
    storage.values.set('q', 'worse');
    await loadSavedQueue(storage, 'q', schema, { ...instant, now: () => 7 });
    storage.values.set('q', 'bad');
    await loadSavedQueue(storage, 'q', schema, { ...instant, now: () => 9 });
    assert.equal(storage.values.get('q.corrupt'), 'bad');
    assert.equal(storage.values.get('q.corrupt.7'), 'worse');
    assert.equal([...storage.values.keys()].filter((k) => k.includes('corrupt')).length, 2);
    assert.equal(r.seen.filter((m) => m.includes('kept under')).length, 2);
  } finally {
    r.restore();
  }
});

test('healthy first sync does not repeat the save the first append made', async () => {
  const storage = memoryStorage();
  const outbox = new ScaleOutbox(storage, conn('u1'), undefined, instant);
  await outbox.append(reading(1));
  const afterAppend = storage.sets;
  await outbox.sync();
  // The one save after upload is the queue emptying; no extra identical write before it.
  assert.equal(storage.sets - afterAppend, 1);
});

test('clearing a corrupt queue never erases a good queue another loader wrote meanwhile', async () => {
  const r = reports();
  try {
    const storage = memoryStorage({ q: 'bad' });
    const good = JSON.stringify({ version: 1 });
    const set = storage.set;
    // While this loader keeps its copy, another one writes a good queue to the main key.
    storage.set = async (key, value) => {
      await set(key, value);
      if (key === 'q.corrupt') storage.values.set('q', good);
    };
    assert.equal(await loadSavedQueue(storage, 'q', schema, instant), null);
    assert.equal(storage.values.get('q'), good, 'the good queue survives');
    assert.equal(storage.values.get('q.corrupt'), 'bad');
  } finally {
    r.restore();
  }
});
