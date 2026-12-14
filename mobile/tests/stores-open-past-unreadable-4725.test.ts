// #4725: a saved record that stops parsing no longer closes a whole store. A cached server answer
// is dropped and read again; a person's own data (a recording, a journal) is copied aside first.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AccountConnection } from '../src/features/account/session.ts';

const id = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function memory() {
  const values = new Map<string, string>();
  return {
    values,
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
    keys: async (prefix: string) => [...values.keys()].filter((name) => name.startsWith(prefix)).sort(),
  };
}
type Mutation = { id: string };
const origin = 'https://example.com';
const day = '2026-10-10';
const clockStart = Date.parse('2026-10-10T12:00:00Z');

test('health: a cached body answer that no longer parses is dropped and read again; the queue opens', async () => {
  const { HealthStore } = await import('../src/features/health/data/HealthStore.ts');
  const { bodySpec } = await import('../src/features/health/data/models.ts');
  const storage = memory();
  const op = {
    id: id(1),
    domain: 'body_metrics',
    date: day,
    payload: { weightKg: 80 },
    acknowledged: false,
    attempted: true,
  };
  storage.values.set(
    'health-records.v1',
    JSON.stringify({
      version: 1,
      origin,
      userId: 'one',
      body: { shapeFromTheFuture: true },
      sleep: [{ nope: 1 }],
      bodyAt: clockStart,
      sleepAt: clockStart,
      operations: [op],
    }),
  );
  const pushed: string[] = [];
  const reads: string[] = [];
  const body = bodySpec(day).schema.parse({ today: { date: day }, recent: [{ date: day }] });
  const connection = {
    origin,
    userId: 'one',
    timezone: 'Australia/Brisbane',
    get: async (path: string) => {
      reads.push(path);
      return path.includes('sleep') ? [] : body;
    },
    post: async (_path: string, envelope: unknown) => {
      pushed.push((envelope as { mutations: Mutation[] }).mutations[0].id);
      return { processed: 1, errors: [] };
    },
  } as unknown as AccountConnection;
  let seq = 60;
  const store = new HealthStore(storage, connection, () => id(seq++), () => {}, () => clockStart);
  await store.initialize();
  assert.equal(store.getSnapshot().ready, true);
  assert.equal(store.getSnapshot().body, null);
  await store.sync();
  assert.deepEqual(pushed, [id(1)], 'the queued change uploads');
  await store.refresh(true);
  assert.ok(reads.some((path) => path.includes('body')), 'body is read again');
  assert.notEqual(store.getSnapshot().body, null);
});

test('home: one unreadable queued change is set aside, the rest upload and new writes work', async () => {
  const { HomeStore } = await import('../src/features/home/data/HomeStore.ts');
  const { UNREADABLE_LABEL } = await import('../src/core/sync/unreadable.ts');
  const storage = memory();
  const rest = (n: number, date: string, extra: Record<string, unknown> = {}) => ({
    kind: 'rest',
    id: id(n),
    date,
    resting: true,
    ...extra,
  });
  const bad = rest(2, '2026-10-11', { resting: 'a shape from a newer build' });
  storage.values.set(
    'home.v1',
    JSON.stringify({
      version: 1,
      origin,
      userId: 'one',
      moods: {},
      preferences: {},
      savedAt: {},
      operations: [rest(1, '2026-10-10'), bad, rest(3, '2026-10-12')],
    }),
  );
  const rests = new Set<string>();
  const posted: string[] = [];
  const connection = {
    origin,
    userId: 'one',
    get: async (_path: string, query?: { from: string }) => ({
      dates: [...rests].filter((date) => date === query?.from),
    }),
    post: async (_path: string, body: unknown) => {
      const { date } = body as { date: string };
      posted.push(date);
      rests.add(date);
      return {};
    },
  } as unknown as AccountConnection;
  let seq = 70;
  const store = new HomeStore(storage, connection, () => id(seq++), () => {}, () => clockStart);
  await store.initialize();
  assert.equal(store.getSnapshot().ready, true);
  await store.sync();
  assert.deepEqual(posted, ['2026-10-10', '2026-10-12']);
  await store.chooseRestDay('2026-10-13', true); // a new write is accepted
  await store.sync();
  assert.deepEqual(posted, ['2026-10-10', '2026-10-12', '2026-10-13']);
  const stored = JSON.parse(storage.values.get('home.v1')!);
  assert.deepEqual(stored.unreadable.map((entry: { raw: unknown }) => entry.raw), [bad]);
  const listed = store.failed();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].label, UNREADABLE_LABEL);
  await store.discardRejected(listed[0].id, true);
  assert.equal(JSON.parse(storage.values.get('home.v1')!).unreadable.length, 0);
});

const activityType = { id: 'treadmill', label: 'Treadmill', icon: 'PersonSimpleWalk', isDistanceBased: false };
const activityConnection = {
  origin,
  userId: 'one',
  timezone: 'Australia/Brisbane',
  get: async () => ({ activityLogs: [] }),
  post: async () => ({ processed: 1, errors: [] }),
} as unknown as AccountConnection;
const activityNow = () => Date.parse('2026-10-12T12:00:00+10:00');

// A recording in progress as a build of this version saved it, then changed so it no longer reads.
async function unreadableRecording(storage: ReturnType<typeof memory>) {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const writer = new ActivityStore(storage, activityConnection, () => id(500), () => {}, activityNow);
  await writer.initialize();
  await writer.start(activityType);
  const saved = JSON.parse(storage.values.get('activities.v1')!);
  const readable = JSON.stringify(saved);
  const unreadable = JSON.stringify({ ...saved, session: { ...saved.session, mode: 'from-a-newer-build' } });
  storage.values.set('activities.v1', unreadable);
  storage.values.set('activities.route.v1', '{"route":"kept"}');
  return { readable, unreadable };
}

test('activities: a recording that no longer parses is copied aside raw and the store opens without it', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const { KEPT_RECORDING_LABEL } = await import('../src/features/activities/data/sync-health.ts');
  const { keptItems } = await import('../src/core/sync/kept-record.ts');
  const storage = memory();
  const { unreadable } = await unreadableRecording(storage);
  let seq = 600;
  const store = new ActivityStore(storage, activityConnection, () => id(seq++), () => {}, activityNow);
  await store.initialize();
  const state = store.getSnapshot();
  assert.equal(state.ready, true);
  assert.equal(state.session, null);
  assert.equal(state.kept.length, 1);
  assert.equal(storage.values.get(state.kept[0].id), unreadable, 'the copy is byte for byte the original');
  assert.equal(
    storage.values.get(`activities.route.v1:unreadable:${state.kept[0].at}`),
    '{"route":"kept"}',
    'its route is kept too',
  );
  assert.equal(keptItems('unreadable', state.kept, KEPT_RECORDING_LABEL, 'x')[0].label, KEPT_RECORDING_LABEL);
  await store.start(activityType); // a new write works
  assert.notEqual(store.getSnapshot().session, null);
  // Opening again before a write reuses the copy rather than adding another.
  const again = new ActivityStore(storage, activityConnection, () => id(seq++), () => {}, activityNow);
  await again.initialize();
  assert.equal(
    [...storage.values.keys()].filter((name) => name.startsWith('activities.v1:unreadable:')).length,
    1,
  );
  await store.discardUnreadable(state.kept[0].id);
  assert.equal(store.getSnapshot().kept.length, 0);
  assert.equal(storage.values.get(state.kept[0].id), undefined);
});

test('activities: a failed copy keeps the store closed and writes nothing', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  const { unreadable } = await unreadableRecording(storage);
  const sets: string[] = [];
  const failing = {
    ...storage,
    set: async (name: string, value: string) => {
      sets.push(name);
      if (name.includes(':unreadable:')) {
        throw new Error('disk full');
      }
      await storage.set(name, value);
    },
  };
  const store = new ActivityStore(failing, activityConnection, () => id(650), () => {}, activityNow);
  await store.initialize();
  assert.equal(store.getSnapshot().ready, false);
  assert.ok(store.getSnapshot().error);
  assert.equal(storage.values.get('activities.v1'), unreadable, 'the original is untouched');
  assert.deepEqual(sets.filter((name) => !name.includes(':unreadable:')), []);
});

test('activities: a kept recording that reads again is restored and its copy removed after the write', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  const { readable } = await unreadableRecording(storage);
  // The record now on disk has no recording; the kept copy is one this version can read.
  const onDisk = JSON.parse(readable);
  storage.values.set('activities.v1', JSON.stringify({ ...onDisk, session: null }));
  storage.values.set('activities.v1:unreadable:5', readable);
  storage.values.set('activities.route.v1:unreadable:5', '{"route":"kept"}');
  storage.values.delete('activities.route.v1');
  const store = new ActivityStore(storage, activityConnection, () => id(660), () => {}, activityNow);
  await store.initialize();
  assert.notEqual(store.getSnapshot().session, null);
  assert.equal(JSON.parse(storage.values.get('activities.v1')!).session.id, onDisk.session.id);
  assert.equal(storage.values.has('activities.v1:unreadable:5'), false);
  assert.equal(storage.values.has('activities.route.v1:unreadable:5'), false);
  assert.equal(store.getSnapshot().kept.length, 0);
});

const journalConnection = {
  origin,
  userId: 'one',
  get: async () => ({}),
  post: async () => ({ processed: 0, errors: [] }),
} as unknown as AccountConnection;

test('journal: a saved record that is not a journal is copied aside raw and an empty one opens', async () => {
  const { WorkoutJournalStore } = await import('../src/features/workouts/logging/WorkoutJournalStore.ts');
  const storage = memory();
  const unreadable = JSON.stringify({ version: 2, origin, userId: 'one', workouts: 'a shape from a newer build' });
  storage.values.set('workout-journal.v1', unreadable);
  const store = new WorkoutJournalStore(storage, journalConnection, () => id(700), () => clockStart);
  await store.initialize();
  const state = store.getSnapshot();
  assert.equal(state.ready, true);
  assert.deepEqual(state.data.workouts, []);
  assert.equal(state.kept.length, 1);
  assert.equal(storage.values.get(state.kept[0].id), unreadable, 'the copy is byte for byte the original');
  assert.equal(store.failed().filter((item) => item.unreadable).length, 1);
  await store.discardRejected(state.kept[0].id);
  assert.equal(store.getSnapshot().kept.length, 0);
  assert.equal(storage.values.has(state.kept[0].id), false);
});

test('journal: a failed copy keeps the store closed and writes nothing', async () => {
  const { WorkoutJournalStore } = await import('../src/features/workouts/logging/WorkoutJournalStore.ts');
  const storage = memory();
  const unreadable = '{"not":"a journal"';
  storage.values.set('workout-journal.v1', unreadable);
  const sets: string[] = [];
  const failing = {
    ...storage,
    set: async (name: string) => {
      sets.push(name);
      throw new Error('disk full');
    },
  };
  const store = new WorkoutJournalStore(failing, journalConnection, () => id(710), () => clockStart);
  await store.initialize();
  assert.equal(store.getSnapshot().ready, false);
  assert.ok(store.getSnapshot().message);
  assert.equal(storage.values.get('workout-journal.v1'), unreadable);
  assert.equal(storage.values.size, 1);
  assert.ok(sets.every((name) => name.includes(':unreadable:')), 'only the copy was attempted');
});

test('restore: a kept record that fails to parse once stays; it is removed only after it reads and is written', async () => {
  const { keepRaw, restoreKept } = await import('../src/core/sync/kept-record.ts');
  const storage = memory();
  const kept = await keepRaw(storage, 'thing.v1', 'raw-bytes', 5);
  let reads = 0;
  const written: string[] = [];
  const parse = async (raw: string) => {
    reads++;
    if (reads === 1) {
      return false; // this build cannot read it yet
    }
    written.push(raw);
    // The copy is still there while the write is happening.
    assert.equal(storage.values.get(kept.id), 'raw-bytes');
    return true;
  };
  assert.deepEqual(await restoreKept(storage, 'thing.v1', parse), [kept]);
  assert.equal(storage.values.get(kept.id), 'raw-bytes');
  assert.deepEqual(await restoreKept(storage, 'thing.v1', parse), []);
  assert.deepEqual(written, ['raw-bytes']);
  assert.equal(storage.values.has(kept.id), false);
  // A restore that throws leaves the copy.
  const again = await keepRaw(storage, 'thing.v1', 'more', 6);
  assert.deepEqual(
    await restoreKept(storage, 'thing.v1', async () => {
      throw new Error('write failed');
    }),
    [again],
  );
  assert.equal(storage.values.get(again.id), 'more');
});

test('journal: a kept journal that reads again is merged back and its copy removed after the write', async () => {
  const { WorkoutJournalStore } = await import('../src/features/workouts/logging/WorkoutJournalStore.ts');
  const { emptyJournal } = await import('../src/features/workouts/logging/workout.ts');
  const storage = memory();
  const aside = {
    id: id(720),
    date: '2026-10-09',
    error: 'x',
    at: 1,
    raw: { a: 1 },
  };
  const readable = JSON.stringify({ ...emptyJournal({ origin, userId: 'one' }), setAside: [aside] });
  storage.values.set('workout-journal.v1:unreadable:5', readable);
  const store = new WorkoutJournalStore(storage, journalConnection, () => id(721), () => clockStart);
  await store.initialize();
  assert.equal(store.getSnapshot().kept.length, 0);
  assert.equal(storage.values.has('workout-journal.v1:unreadable:5'), false);
  assert.deepEqual(store.getSnapshot().data.setAside.map((item) => item.id), [id(720)]);
  assert.deepEqual(JSON.parse(storage.values.get('workout-journal.v1')!).setAside.map((item: { id: string }) => item.id), [id(720)]);
});

test('activities: a recording started while a kept one is being restored stays; the kept copy stays', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  const { readable } = await unreadableRecording(storage);
  const onDisk = JSON.parse(readable);
  storage.values.set('activities.v1', JSON.stringify({ ...onDisk, session: null }));
  storage.values.set('activities.v1:unreadable:5', readable);
  storage.values.set('activities.route.v1:unreadable:5', '{"route":"kept"}');
  storage.values.delete('activities.route.v1');
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let reached: () => void = () => {};
  const waiting = new Promise<void>((resolve) => (reached = resolve));
  const slow = {
    ...storage,
    get: async (name: string) => {
      if (name === 'activities.route.v1:unreadable:5') {
        reached();
        await held;
      }
      return storage.get(name);
    },
  };
  const store = new ActivityStore(slow, activityConnection, () => id(670), () => {}, activityNow);
  const opening = store.initialize();
  await waiting;
  await store.start(activityType); // the person starts a recording while the restore waits
  const started = store.getSnapshot().session!.id;
  release();
  await opening;
  assert.equal(store.getSnapshot().session!.id, started, 'the new recording stays');
  assert.equal(JSON.parse(storage.values.get('activities.v1')!).session.id, started);
  assert.equal(storage.values.has('activities.v1:unreadable:5'), true, 'the kept copy stays');
  assert.equal(storage.values.has('activities.route.v1:unreadable:5'), true);
  assert.equal(storage.values.has('activities.route.v1'), false, 'its route is not loaded');
  assert.equal(store.getSnapshot().kept.length, 1);
});
