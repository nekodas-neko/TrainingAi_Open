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

// Two journals, each with one active workout, written by real stores so the records are valid.
async function twoJournals() {
  const { WorkoutJournalStore } = await import('../src/features/workouts/logging/WorkoutJournalStore.ts');
  const { loggingFixture, programId } = await import('./logging-fixture.ts');
  const f = loggingFixture();
  const make = async () => {
    const storage = memory();
    const store = new WorkoutJournalStore(storage, f.connection, f.uuid, () => clockStart);
    await store.initialize();
    const workoutId = await store.start(f.session, programId);
    return { storage, workoutId: workoutId!, raw: storage.values.get('workout-journal.v1')! };
  };
  const live = await make();
  const kept = await make();
  return { f, live, kept, WorkoutJournalStore };
}

test('journal restore: person-set preferences are merged, the live value winning key by key', async () => {
  const { f, live, kept, WorkoutJournalStore } = await twoJournals();
  const liveJournal = JSON.parse(live.raw);
  liveJournal.workouts = [];
  liveJournal.preferences = { units: {}, unitsByName: { squat: 'kg' }, timers: { warmup: true, setup: false } };
  live.storage.values.set('workout-journal.v1', JSON.stringify(liveJournal));
  const keptJournal = JSON.parse(kept.raw);
  keptJournal.workouts = [];
  keptJournal.preferences = {
    units: { someLift: 'lb' },
    unitsByName: { squat: 'lb', press: 'lb' },
    timers: { warmup: false, setup: true, warmupSeconds: 90 },
  };
  live.storage.values.set('workout-journal.v1:unreadable:5', JSON.stringify(keptJournal));
  const store = new WorkoutJournalStore(live.storage, f.connection, f.uuid, () => clockStart);
  await store.initialize();
  const { preferences } = store.getSnapshot().data;
  assert.deepEqual(preferences.unitsByName, { squat: 'kg', press: 'lb' });
  assert.deepEqual(preferences.units, { someLift: 'lb' });
  assert.equal(preferences.timers.setup, false, 'a live setting stands');
  assert.equal(preferences.timers.warmup, false, 'a kept setting fills what the live journal never set');
  assert.equal(preferences.timers.warmupSeconds, 90);
  assert.equal(live.storage.values.has('workout-journal.v1:unreadable:5'), false);
  assert.deepEqual(JSON.parse(live.storage.values.get('workout-journal.v1')!).preferences.unitsByName, {
    squat: 'kg',
    press: 'lb',
  });
});

test('journal restore: two active workouts end as one active and one set aside', async () => {
  const { f, live, kept, WorkoutJournalStore } = await twoJournals();
  live.storage.values.set('workout-journal.v1:unreadable:5', kept.raw);
  const store = new WorkoutJournalStore(live.storage, f.connection, f.uuid, () => clockStart);
  await store.initialize();
  const { workouts, setAside } = store.getSnapshot().data;
  assert.deepEqual(workouts.map((w) => w.id), [live.workoutId]);
  assert.equal(workouts.filter((w) => w.status === 'active').length, 1);
  assert.deepEqual(setAside.map((item) => item.id), [kept.workoutId]);
  assert.equal(setAside[0].error, 'Multiple active workouts in storage.');
  assert.equal(live.storage.values.has('workout-journal.v1:unreadable:5'), false);
});

test('journal restore: a kept workout the live journal already holds is not brought back over it', async () => {
  const { f, live, WorkoutJournalStore } = await twoJournals();
  const stale = JSON.parse(live.raw);
  stale.workouts[0].sessionName = 'an older copy';
  live.storage.values.set('workout-journal.v1:unreadable:5', JSON.stringify(stale));
  const store = new WorkoutJournalStore(live.storage, f.connection, f.uuid, () => clockStart);
  await store.initialize();
  assert.equal(store.getSnapshot().data.workouts.length, 1);
  assert.notEqual(store.getSnapshot().data.workouts[0].sessionName, 'an older copy');
});

test('activities: a route kept on a second open is saved under the session copy\'s stamp and comes back', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  const { readable } = await unreadableRecording(storage);
  let failRoute = true;
  const flaky = {
    ...storage,
    set: async (name: string, value: string) => {
      if (failRoute && name.startsWith('activities.route.v1:unreadable:')) {
        throw new Error('disk full');
      }
      await storage.set(name, value);
    },
  };
  let clock = activityNow();
  const first = new ActivityStore(flaky, activityConnection, () => id(680), () => {}, () => clock);
  await first.initialize();
  assert.equal(first.getSnapshot().ready, false, 'the route copy failed, so the store stays closed');
  failRoute = false;
  clock += 5000;
  const second = new ActivityStore(flaky, activityConnection, () => id(681), () => {}, () => clock);
  await second.initialize();
  const [kept] = second.getSnapshot().kept;
  assert.equal(
    storage.values.get(`activities.route.v1:unreadable:${kept.at}`),
    '{"route":"kept"}',
    'the route copy sits under the session copy\'s stamp',
  );
  // A build that can read the recording again brings it back with its route.
  storage.values.set(kept.id, readable);
  storage.values.set(
    `activities.route.v1:unreadable:${kept.at}`,
    JSON.stringify({
      startMs: JSON.parse(readable).session.startMs,
      origin,
      userId: 'one',
      points: [],
    }),
  );
  storage.values.delete('activities.v1');
  storage.values.set('activities.v1', JSON.stringify({ ...JSON.parse(readable), session: null }));
  const third = new ActivityStore(storage, activityConnection, () => id(682), () => {}, () => clock);
  await third.initialize();
  assert.notEqual(third.getSnapshot().session, null);
  assert.deepEqual(
    [...storage.values.keys()].filter((name) => name.includes(':unreadable:')),
    [],
    'no copy, listed or not, is left behind',
  );
});

test('a storage that cannot list its keys does not close an activities or journal store that opened', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const { WorkoutJournalStore } = await import('../src/features/workouts/logging/WorkoutJournalStore.ts');
  const broken = () => {
    const storage = memory();
    return { ...storage, values: storage.values, keys: async () => { throw new Error('listing failed'); } };
  };
  const activities = new ActivityStore(broken(), activityConnection, () => id(690), () => {}, activityNow);
  await activities.initialize();
  assert.equal(activities.getSnapshot().ready, true);
  assert.equal(activities.getSnapshot().error, null);
  const journal = new WorkoutJournalStore(broken(), journalConnection, () => id(691), () => clockStart);
  await journal.initialize();
  assert.equal(journal.getSnapshot().ready, true);
  assert.equal(journal.getSnapshot().message, null);
});

test('journal restore: a store cancelled while the merge write waits keeps the kept copy', async () => {
  const { WorkoutJournalStore } = await import('../src/features/workouts/logging/WorkoutJournalStore.ts');
  const { emptyJournal } = await import('../src/features/workouts/logging/workout.ts');
  const storage = memory();
  const aside = { id: id(730), date: '2026-10-09', error: 'x', at: 1, raw: { a: 1 } };
  const readable = JSON.stringify({ ...emptyJournal({ origin, userId: 'one' }), setAside: [aside] });
  storage.values.set('workout-journal.v1:unreadable:5', readable);
  let store!: InstanceType<typeof WorkoutJournalStore>;
  let cancelled = false;
  // A sign-out or account switch lands while the restore's merge write is waiting to run.
  const racing = {
    ...storage,
    get: async (k: string) => {
      if (k === 'workout-journal.v1:unreadable:5' && !cancelled) {
        cancelled = true;
        setTimeout(() => store.cancel(), 0);
      }
      return storage.get(k);
    },
    set: async (k: string, v: string) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return storage.set(k, v);
    },
  };
  store = new WorkoutJournalStore(racing as typeof storage, journalConnection, () => id(731), () => clockStart);
  await store.initialize();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(storage.values.get('workout-journal.v1:unreadable:5'), readable, 'the kept journal is still on the phone');
});

// #4745: a kept recording older than the workout journal's stale line is not resumed as live.
async function keptRecording(storage: ReturnType<typeof memory>, begunAt: number, lastFixAt: number | null) {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const writer = new ActivityStore(storage, activityConnection, () => id(700), () => {}, () => begunAt);
  await writer.initialize();
  await writer.start(activityType);
  await writer.begin();
  const saved = JSON.parse(storage.values.get('activities.v1')!);
  storage.values.set('activities.v1', JSON.stringify({ ...saved, session: null }));
  storage.values.set('activities.v1:unreadable:5', JSON.stringify(saved));
  const points =
    lastFixAt === null
      ? []
      : [
          { lat: -27.4, lng: 153.0, t: begunAt + 1000 },
          { lat: -27.4001, lng: 153.0001, t: lastFixAt },
        ];
  storage.values.set(
    'activities.route.v1:unreadable:5',
    JSON.stringify({ version: 1, origin, userId: 'one', startMs: begunAt, points }),
  );
  return saved;
}
const WEEKS = 21 * 86_400_000;

test('activities: a kept recording left open for weeks is not resumed; it is offered to save or discard (#4745)', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const { staleRecordingItems } = await import('../src/features/activities/data/sync-health.ts');
  const storage = memory();
  const begun = activityNow() - WEEKS;
  await keptRecording(storage, begun, begun + 20 * 60_000);
  const store = new ActivityStore(storage, activityConnection, () => id(710), () => {}, activityNow);
  await store.initialize();
  const state = store.getSnapshot();
  assert.equal(state.session, null, 'not put back as the live recording');
  assert.equal(state.kept.length, 1);
  assert.equal(state.kept[0].stale?.savable, true);
  assert.equal(storage.values.has('activities.v1:unreadable:5'), true, 'the copy is kept');
  const [item] = staleRecordingItems(state.kept);
  assert.equal(item.saveable, true);
  assert.match(item.error, /never finished\. Save it to that day, or discard it/);
  // Save: kept as it stood at its last fix (20 minutes), on the day it began.
  await store.saveKeptRecording(state.kept[0].id);
  const row = store.getSnapshot().rows.at(-1)!.payload;
  assert.equal(row.durationMin, 20);
  assert.equal(store.getSnapshot().kept.length, 0);
  assert.equal(
    [...storage.values.keys()].filter((name) => name.includes(':unreadable:')).length,
    0,
    'the copy and its route copy go after the save',
  );
  assert.equal(store.getSnapshot().session, null);
});

test('activities: discarding a stale kept recording removes it and its route copy (#4745)', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  const begun = activityNow() - WEEKS;
  await keptRecording(storage, begun, begun + 20 * 60_000);
  const store = new ActivityStore(storage, activityConnection, () => id(711), () => {}, activityNow);
  await store.initialize();
  await store.discardUnreadable(store.getSnapshot().kept[0].id);
  assert.equal(store.getSnapshot().kept.length, 0);
  assert.equal([...storage.values.keys()].filter((name) => name.includes(':unreadable:')).length, 0);
  assert.equal(store.getSnapshot().rows.length, 0, 'nothing was saved');
});

test('activities: a stale kept recording with nothing recorded can only be discarded (#4745)', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  await keptRecording(storage, activityNow() - WEEKS, null);
  const store = new ActivityStore(storage, activityConnection, () => id(712), () => {}, activityNow);
  await store.initialize();
  assert.equal(store.getSnapshot().kept[0].stale?.savable, false);
  await assert.rejects(store.saveKeptRecording(store.getSnapshot().kept[0].id));
  assert.equal(store.getSnapshot().rows.length, 0);
});

test('activities: a stale kept indoor recording with no route is saved at its last tally, not offered only Discard (#4745)', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  const begun = activityNow() - WEEKS;
  await keptRecording(storage, begun, null);
  // A treadmill has no fixes; its cadence tally ran for 45 minutes.
  storage.values.set(
    'activities.pace.v1:unreadable:5',
    JSON.stringify({
      version: 1,
      origin,
      userId: 'one',
      startMs: begun,
      tallies: {},
      readings: [
        [60, 150],
        [45 * 60, 152],
      ],
    }),
  );
  const store = new ActivityStore(storage, activityConnection, () => id(714), () => {}, activityNow);
  await store.initialize();
  assert.equal(store.getSnapshot().kept[0].stale?.savable, true);
  await store.saveKeptRecording(store.getSnapshot().kept[0].id);
  assert.equal(store.getSnapshot().rows.at(-1)!.payload.durationMin, 45);
});

test('activities: a recording saved whose copy will not go is reported saved, and a second Save does not replace it (#4745)', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  const begun = activityNow() - WEEKS;
  await keptRecording(storage, begun, begun + 20 * 60_000);
  let failing = true;
  const flaky = {
    ...storage,
    remove: async (name: string) => {
      if (failing && name === 'activities.v1:unreadable:5') throw new Error('disk');
      return storage.remove(name);
    },
  };
  const store = new ActivityStore(flaky, activityConnection, () => id(715), () => {}, activityNow);
  await store.initialize();
  const kept = store.getSnapshot().kept[0].id;
  const first = await store.saveKeptRecording(kept);
  assert.equal(first.copyLeft, true, 'saved, copy still listed');
  // #4745: the listed copy is worded as a leftover, not as an unsaved recording, and offers no Save.
  const { staleRecordingItems, SAVED_COPY_DISCARD_TITLE, SAVED_COPY_DISCARD_MESSAGE } = await import(
    '../src/features/activities/data/sync-health.ts'
  );
  const [leftover] = staleRecordingItems(store.getSnapshot().kept);
  assert.equal(leftover.copyOfSaved, true);
  assert.equal(leftover.saveable, false);
  assert.match(leftover.error, /recording is saved/);
  assert.equal(SAVED_COPY_DISCARD_TITLE, 'Discard this leftover copy?');
  assert.doesNotMatch(SAVED_COPY_DISCARD_MESSAGE, /never saved/);
  const row = store.getSnapshot().rows.at(-1)!.payload;
  assert.equal(row.durationMin, 20);
  assert.equal(store.getSnapshot().kept.length, 1);
  failing = false;
  const rowsBefore = store.getSnapshot().rows.length;
  const second = await store.saveKeptRecording(kept);
  assert.equal(second.copyLeft, false);
  assert.equal(store.getSnapshot().rows.length, rowsBefore, 'no second row');
  assert.deepEqual(store.getSnapshot().rows.at(-1)!.payload, row, 'the saved row is as the first Save wrote it');
  assert.equal(store.getSnapshot().kept.length, 0);
});

test('activities: a kept recording still going on (last fix minutes ago) is resumed as before (#4745)', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  const begun = activityNow() - 6 * 3_600_000; // began over four hours ago but is still recording
  await keptRecording(storage, begun, activityNow() - 120_000);
  const store = new ActivityStore(storage, activityConnection, () => id(713), () => {}, activityNow);
  await store.initialize();
  assert.notEqual(store.getSnapshot().session, null);
  assert.equal(store.getSnapshot().kept.length, 0);
});

const recentBegin = () => activityNow() - 600_000;
const recentFix = () => activityNow() - 120_000;

test('activities restore: a fix saved before the route copy goes back is kept after the old points, not instead of them (#4745)', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  const begun = recentBegin();
  await keptRecording(storage, begun, recentFix());
  let injected = false;
  const racing = {
    ...storage,
    get: async (name: string) => {
      // The first read of the live route after the recording is back: a fix has landed and been saved.
      if (name === 'activities.route.v1' && !injected && storage.values.get('activities.v1')?.includes('"session":{')) {
        injected = true;
        storage.values.set(
          'activities.route.v1',
          JSON.stringify({
            version: 1,
            origin,
            userId: 'one',
            startMs: begun,
            points: [{ lat: -27.5, lng: 153.1, t: activityNow() - 1000 }],
          }),
        );
      }
      return storage.get(name);
    },
  };
  const store = new ActivityStore(racing, activityConnection, () => id(720), () => {}, activityNow);
  await store.initialize();
  assert.equal(injected, true, 'the race happened');
  const times = JSON.parse(storage.values.get('activities.route.v1')!).points.map((p: { t: number }) => p.t);
  assert.deepEqual(times, [begun + 1000, recentFix(), activityNow() - 1000], 'old points first, then the new fix');
  assert.equal(store.getSnapshot().route.length, 3);
  assert.equal(store.getSnapshot().kept.length, 0);
});

test('activities restore: if a companion copy cannot be put back the recording does not come back and every copy stays (#4745)', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  await keptRecording(storage, recentBegin(), recentFix());
  const failing = {
    ...storage,
    set: async (name: string, value: string) => {
      if (name === 'activities.route.v1') {
        throw new Error('disk full');
      }
      await storage.set(name, value);
    },
  };
  const store = new ActivityStore(failing, activityConnection, () => id(721), () => {}, activityNow);
  await store.initialize();
  assert.equal(store.getSnapshot().ready, true);
  assert.equal(store.getSnapshot().session, null, 'no live recording whose copy is still listed');
  assert.equal(JSON.parse(storage.values.get('activities.v1')!).session, null);
  assert.equal(store.getSnapshot().kept.length, 1, 'the copy is still listed');
  assert.equal(storage.values.has('activities.v1:unreadable:5'), true);
  assert.equal(storage.values.has('activities.route.v1:unreadable:5'), true);
});

test('activities restore: if a companion copy will not go, the recording copy stays listed with it (#4745)', async () => {
  const { ActivityStore } = await import('../src/features/activities/data/ActivityStore.ts');
  const storage = memory();
  await keptRecording(storage, recentBegin(), recentFix());
  const stuck = {
    ...storage,
    remove: async (name: string) => {
      if (name === 'activities.route.v1:unreadable:5') {
        throw new Error('locked');
      }
      await storage.remove(name);
    },
  };
  const store = new ActivityStore(stuck, activityConnection, () => id(722), () => {}, activityNow);
  await store.initialize();
  assert.equal(storage.values.has('activities.route.v1:unreadable:5'), true);
  assert.equal(storage.values.has('activities.v1:unreadable:5'), true, 'still listed, so Discard can finish');
  assert.equal(store.getSnapshot().kept.length, 1);
});
