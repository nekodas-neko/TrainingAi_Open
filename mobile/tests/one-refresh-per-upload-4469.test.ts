import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { HealthStore } from '../src/features/health/data/HealthStore.ts';
import { HomeStore } from '../src/features/home/data/HomeStore.ts';
import { ActivityStore } from '../src/features/activities/data/ActivityStore.ts';
import { WorkoutCatalogStore } from '../src/features/workouts/WorkoutCatalogStore.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { manualHealthWritePaths } from '../src/features/health/data/manual-write-paths.ts';
import { homeWritePaths } from '../src/features/home/data/models.ts';
import { bodySpec } from '../src/features/health/data/models.ts';
import { healthChanged } from '../src/features/health/data/health-changed.ts';
import { homeChanged } from '../src/features/home/data/home-changed.ts';
import { activityChanged } from '../src/features/activities/data/activity-changed.ts';
import { workoutFixture } from './workout-fixture.ts';

// #4469 item 1: a queue that drains after a week offline invalidates once, not once per change.
// Made-up numbers throughout; one counting connection serves every store, the resources and the
// catalogue, so every request is counted in the same place.
const timezone = 'Australia/Brisbane';
const day = '2026-10-10';
// Measured on main before the change: the edit and its confirmation each asked for the catalogue (2),
// and the views were read 31 times. The confirmation of a body weight no longer asks for it (1).
const PINNED_CATALOGUE = 1;
const PINNED_READS = 31;
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sleep = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  for (let i = 0; i < 20; i++) await sleep();
};

function rig() {
  const values = new Map<string, string>();
  const counts = { writes: 0, removes: 0 };
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      counts.writes++;
      values.set(key, value);
    },
    remove: async (key: string) => {
      counts.removes++;
      values.delete(key);
    },
  };
  const fixture = workoutFixture();
  const reads: string[] = [];
  let online = false;
  let dropAfter = Infinity;
  let pushes = 0;
  let weight = 80;
  const moods = new Map<string, Record<string, unknown>>();
  const activities = new Map<string, Record<string, unknown>>();
  const body = () =>
    bodySpec(day).schema.parse({
      today: {
        date: day,
        weightKg: weight,
        bodyFat: null,
        bodyFatCorrected: null,
        bodyFatIsCorrected: false,
        waterMl: 0,
      },
      recent: [
        {
          date: day,
          weightKg: weight,
          bodyFat: null,
          bodyFatCorrected: null,
          bodyFatIsCorrected: false,
          waterMl: 0,
        },
      ],
      latestWeightKg: weight,
      latestWeightDate: day,
    });
  const connection = {
    ...fixture.reader,
    timezone,
    get: async (path: string, query?: Record<string, string>): Promise<unknown> => {
      if (!online) throw new Error('offline');
      reads.push(query?.tab ? `${path}?tab=${query.tab}` : path);
      if (path === '/api/body-metadata') return body();
      if (path === '/api/mood') return moods.get(query!.date) ?? null;
      if (path === '/api/activity-logs' || path === '/api/day-log') {
        return { date: query?.date, activityLogs: [...activities.values()] };
      }
      return fixture.reader.get(path, query);
    },
    post: async (path: string, envelope: unknown) => {
      if (!online || pushes >= dropAfter) throw new Error('offline');
      assert.equal(path, '/api/sync/push');
      pushes++;
      const m = (
        envelope as {
          mutations: {
            id: string;
            domain: string;
            date: string;
            payload: Record<string, unknown>;
          }[];
        }
      ).mutations[0];
      if (m.domain === 'body_metrics') weight = Number(m.payload.weightKg ?? weight);
      if (m.domain === 'mood_logs') {
        moods.set(m.date, {
          ...m.payload,
          id: m.id,
          userId: fixture.reader.userId,
          logDate: m.date,
        });
      }
      if (m.domain === 'activity_logs') {
        activities.set(String(m.payload.id), {
          ...m.payload,
          distanceKm: null,
          notes: null,
        });
      }
      return { processed: 1, errors: [] };
    },
  };
  const resources = new WorkoutResources(
    storage,
    connection as never,
    () => 0,
    () => id(900),
  );
  const catalogue = new WorkoutCatalogStore(storage, connection as never, () => 0);
  const invalidateWorkouts = () => void catalogue.invalidate();
  const log = { health: 0, home: 0, activity: 0, catalogueAsked: 0 };
  const watch = (paths: string[]) => {
    for (const path of paths) {
      const spec = { path, schema: z.unknown() };
      void resources.load(spec);
      resources.watch(spec);
    }
  };
  return {
    storage,
    connection,
    resources,
    catalogue,
    reads,
    counts,
    log,
    watch,
    invalidateWorkouts,
    online: (value: boolean) => {
      online = value;
    },
    dropAfter: (n: number) => {
      dropAfter = pushes + n;
    },
    catalogueFetches: () => reads.filter((p) => p === '/api/workout-data?tab=meta').length,
    viewReads: () =>
      reads.filter(
        (p) =>
          p !== '/api/workout-data?tab=meta' &&
          !/next-session$|tab=all|exercise-library|muscle-recovery/.test(p),
      ),
  };
}

type Rig = ReturnType<typeof rig>;
const watchedHealth = [...manualHealthWritePaths, '/api/body-metadata'];

async function health(r: Rig, n: number) {
  const calls: unknown[] = [];
  const changed = healthChanged(r.resources, () => timezone, r.invalidateWorkouts);
  let seq = 1;
  const store = new HealthStore(
    r.storage,
    r.connection as never,
    () => id(seq++),
    (change) => {
      calls.push(change);
      r.log.health++;
      changed(change);
    },
    () => 0,
  );
  await store.refresh();
  for (let i = 0; i < n; i++) await store.logMetric('weightKg', 70 + i, day);
  return { store, calls };
}
async function home(r: Rig, n: number, kinds: string[] = []) {
  const changed = homeChanged(r.resources, r.invalidateWorkouts);
  let seq = 1;
  const store = new HomeStore(
    r.storage,
    r.connection as never,
    () => id(seq++),
    (kind) => {
      kinds.push(kind);
      r.log.home++;
      changed(kind);
    },
    () => 0,
  );
  await store.initialize();
  for (let i = 0; i < n; i++) {
    await store.saveMood(`2026-10-0${i + 1}`, {
      energyLevel: 'good',
      soreMuscles: [],
      bodyState: [],
      suggestedSoreMuscles: [],
    });
  }
  return store;
}
async function activities(r: Rig, n: number) {
  const changed = activityChanged(r.resources, r.invalidateWorkouts);
  let seq = 1;
  const store = new ActivityStore(
    r.storage,
    r.connection as never,
    () => id(seq++),
    () => {
      r.log.activity++;
      changed();
    },
    () => Date.parse('2026-10-10T02:00:00Z'),
  );
  await store.initialize();
  const type = {
    id: 'treadmill',
    label: 'Treadmill',
    icon: 'PersonSimpleWalk',
    isDistanceBased: false,
  };
  for (let i = 0; i < n; i++) {
    await store.recordCompleted(type, 20 + i);
    await store.save(timezone);
  }
  return store;
}

// Gets the catalogue loaded, the Home views watched, and the queue filled while offline; then
// zeroes every counter so what is measured is the run.
async function ready(r: Rig, queue: (r: Rig) => Promise<{ sync: () => Promise<void> }>) {
  r.online(true);
  await r.catalogue.initialize();
  r.watch(watchedHealth);
  await settle();
  r.online(false);
  const store = await queue(r);
  await settle();
  r.online(true);
  r.reads.length = 0;
  r.counts.writes = 0;
  r.counts.removes = 0;
  r.log.health = r.log.home = r.log.activity = 0;
  return store;
}
const activityViews = [
  '/api/day-log',
  '/api/calendar-data',
  '/api/cardio-week',
  '/api/streak-data',
];
const homeViews = homeWritePaths('mood');
// Each watched view was read once by the end of the run (the upload read-back of the body is its own request).
const readOnce = (r: Rig, paths: string[], skip: string[] = []) => {
  for (const path of paths.filter((p) => !skip.includes(p))) {
    assert.equal(r.reads.filter((p) => p === path).length, 1, `${path} read once`);
  }
};

test('five queued health changes: one invalidation, no catalogue fetch, each watched view re-read once', async () => {
  const r = rig();
  const store = await ready(r, (x) => health(x, 5).then((m) => m.store));
  await store.sync();
  await settle();
  assert.equal(r.log.health, 1);
  assert.equal(r.catalogueFetches(), 0, 'a body weight cannot alter the program');
  readOnce(r, watchedHealth, ['/api/body-metadata']);
});

test('the callback asks for the catalogue unless the change cannot alter it', () => {
  for (const [change, asked] of [
    [undefined, 1],
    [{ workouts: true }, 1],
    [{ workouts: false }, 0],
  ] as const) {
    let asks = 0;
    healthChanged(
      null,
      () => timezone,
      () => asks++,
    )(change);
    assert.equal(asks, asked);
  }
  for (const [kind, asked] of [
    ['mood', 1],
    ['rest', 1],
    ['goal-review', 0],
    ['preferences', 0],
  ] as const) {
    let asks = 0;
    homeChanged(null, () => asks++)(kind);
    assert.equal(asks, asked, kind);
  }
});

test('five queued mood changes: one invalidation, one catalogue fetch, each watched view re-read once', async () => {
  const r = rig();
  const store = await ready(r, (x) => home(x, 5));
  r.watch(homeViews);
  await settle();
  r.reads.length = 0;
  await store.sync();
  await settle();
  assert.equal(r.log.home, 1);
  assert.ok(r.catalogueFetches() <= 1);
  readOnce(r, homeViews, ['/api/mood', '/api/next-session']);
});

test('five queued activities: one invalidation, one catalogue fetch, each watched view re-read once', async () => {
  const r = rig();
  const store = await ready(r, (x) => activities(x, 5));
  r.watch(activityViews);
  await settle();
  r.reads.length = 0;
  await store.sync();
  await settle();
  assert.equal(r.log.activity, 1);
  assert.ok(r.catalogueFetches() <= 1);
  readOnce(r, activityViews, ['/api/day-log']);
});

test('a run that confirms three changes and then loses the connection invalidates once, for the three', async () => {
  const r = rig();
  const store = (await ready(r, (x) => health(x, 5).then((m) => m.store))) as HealthStore;
  r.dropAfter(3);
  await store.sync();
  await settle();
  assert.equal(r.log.health, 1);
  assert.equal(store.getSnapshot().operations.length, 2);
  readOnce(r, watchedHealth, ['/api/body-metadata']);
});

test('a run that confirms nothing does not invalidate', async () => {
  const r = rig();
  const store = await ready(r, (x) => health(x, 5).then((m) => m.store));
  r.dropAfter(0);
  await store.sync();
  await settle();
  assert.equal(r.log.health, 0);
  assert.equal(r.reads.length, 0);
});

test('Home and Activities: a run that confirms three and loses the connection invalidates once', async () => {
  const a = rig();
  const homeStore = await ready(a, (x) => home(x, 5));
  a.dropAfter(3);
  await homeStore.sync();
  await settle();
  assert.equal(a.log.home, 1);
  const b = rig();
  const activityStore = await ready(b, (x) => activities(x, 5));
  b.dropAfter(3);
  await activityStore.sync();
  await settle();
  assert.equal(b.log.activity, 1);
});

test('three revision bumps during one catalogue fetch give exactly one follow-up fetch', async () => {
  const r = rig();
  r.online(true);
  await r.catalogue.initialize();
  r.reads.length = 0;
  void r.catalogue.invalidate();
  void r.catalogue.invalidate();
  void r.catalogue.invalidate();
  void r.catalogue.invalidate();
  await settle();
  assert.equal(r.catalogueFetches(), 2);
});

test('one change made by hand online reads the same views as before; only the catalogue is asked once less', async () => {
  const r = rig();
  r.online(true);
  await r.catalogue.initialize();
  r.watch(watchedHealth);
  await settle();
  const changed = healthChanged(r.resources, () => timezone, r.invalidateWorkouts);
  let n = 0;
  const store = new HealthStore(
    r.storage,
    r.connection as never,
    () => id(++n),
    (c) => {
      r.log.health++;
      changed(c);
    },
    () => 0,
  );
  await store.refresh();
  await settle();
  r.reads.length = 0;
  r.log.health = 0;
  await store.logMetric('weightKg', 71, day);
  await settle();
  assert.equal(r.log.health, 2, 'at once from the edit, once more when the upload is confirmed');
  assert.equal(r.catalogueFetches(), PINNED_CATALOGUE);
  assert.equal(r.viewReads().length, PINNED_READS);
});

// The callback now runs when the run ends. If it throws there, the store must already have let go
// of the run: otherwise it stays "syncing" for ever and nothing behind it uploads.
// A connection that counts the uploads that were answered, and can act just before each one.
const counted = (r: Rig, before: (answered: number) => void = () => {}) => {
  const sent = { ok: 0 };
  const connection = {
    ...r.connection,
    post: async (path: string, envelope: unknown) => {
      before(sent.ok);
      const answer = await r.connection.post(path, envelope);
      sent.ok++;
      return answer;
    },
  };
  return { sent, connection };
};
const treadmill = { id: 'treadmill', label: 'Treadmill', icon: 'PersonSimpleWalk', isDistanceBased: false };
// Each store with two changes queued by hand, and `changed` as its callback.
type Queued = { sync: () => Promise<void>; cancel: () => void; getSnapshot: () => { syncing: boolean } };
const cases: [string, (r: Rig, c: unknown, changed: () => void) => Promise<Queued>][] = [
  ['health', async (r, c, fail) => {
    let seq = 1;
    const store = new HealthStore(r.storage, c as never, () => id(seq++), fail, () => 0);
    await store.refresh();
    await store.logMetric('weightKg', 70, day);
    await store.logMetric('weightKg', 71, day);
    return store;
  }],
  ['home', async (r, c, fail) => {
    let seq = 1;
    const store = new HomeStore(r.storage, c as never, () => id(seq++), fail, () => 0);
    await store.initialize();
    for (const date of ['2026-10-01', '2026-10-02']) {
      await store.saveMood(date, { energyLevel: 'good', soreMuscles: [], bodyState: [], suggestedSoreMuscles: [] });
    }
    return store;
  }],
  ['activities', async (r, c, fail) => {
    let seq = 1;
    const store = new ActivityStore(r.storage, c as never, () => id(seq++), fail, () => Date.parse('2026-10-10T02:00:00Z'));
    await store.initialize();
    for (const minutes of [20, 21]) {
      await store.recordCompleted(treadmill, minutes);
      await store.save(timezone);
    }
    return store;
  }],
];

test('a callback that throws at the end of a run does not wedge the queue', async () => {
  for (const [name, build] of cases) {
    const r = rig();
    const { sent, connection } = counted(r);
    let armed = false;
    let threw = 0;
    // Quiet while the queue is filled by hand; throws once, at the end of the first run.
    const fail = () => {
      if (armed && !threw++) throw new Error('a listener broke');
    };
    const store = await build(r, connection, fail);
    await settle();
    r.online(true);
    r.dropAfter(1);
    armed = true;
    await store.sync();
    await settle();
    assert.equal(threw, 1, `${name}: the callback ran and threw`);
    assert.equal(sent.ok, 1, `${name}: one change uploaded before the connection dropped`);
    assert.equal(store.getSnapshot().syncing, false, `${name}: not left syncing`);
    r.dropAfter(10);
    await store.sync();
    await settle();
    assert.equal(sent.ok, 2, `${name}: the change behind it uploads on the next run`);
  }
});

test('a run that is cancelled after a change was confirmed announces nothing', async () => {
  for (const [name, build] of cases) {
    const r = rig();
    let armed = false;
    let announced = 0;
    let store: Queued | null = null;
    // What sign-out and clear account do, landing between the first upload and the second.
    const { sent, connection } = counted(r, (answered) => {
      if (armed && answered === 1) store?.cancel();
    });
    store = await build(r, connection, () => {
      if (armed) announced++;
    });
    await settle();
    r.online(true);
    r.dropAfter(10);
    armed = true;
    await store.sync();
    await settle();
    assert.ok(sent.ok >= 1, `${name}: a change was confirmed before the cancel`);
    assert.equal(announced, 0, `${name}: a cancelled run does not announce`);
  }
});
