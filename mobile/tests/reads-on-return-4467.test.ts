import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { AppearancePreferences } from '../src/features/settings/appearance.ts';
import { HomeStore } from '../src/features/home/data/HomeStore.ts';

// #4467 item 2: what a return to the app sends. The Oura feed, the ring-battery alert and the
// workout data provider are the real components, rendered in jsdom; only the account, storage and
// notification modules around them are stand-ins. Every connection counts its reads.
const stubs = here('./reads-on-return-stubs.ts');
const provider = here('../../src/features/workouts/data/WorkoutDataProvider.tsx');
const ring = here('../../src/features/devices/RingBatteryAlerts.tsx');
const feed = here('../../src/features/devices/OuraFeedProvider.tsx');
const dom = await loadDom([
  {
    from: provider,
    to: stubs,
    specifiers: [
      'expo-crypto',
      '../../account/AccountProvider',
      '../../../core/storage/StorageProvider',
      '../WorkoutProvider',
    ],
  },
  {
    from: ring,
    to: stubs,
    specifiers: [
      '../../core/storage/StorageProvider',
      '../../integrations/notifications/platform',
      '../account/AccountProvider',
    ],
  },
  { from: feed, to: stubs, specifiers: ['../account/AccountProvider'] },
]);
const { world } = await import(stubs);
const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { WorkoutResourcesProvider } = await import(provider);
const { RingBatteryAlerts } = await import(ring);
const { OuraFeedProvider, useOuraFeed } = await import(feed);
const { notifyRingAlertSaved } = await import(
  '../src/features/devices/data/ring-battery.ts'
);
const { ouraConnectionSpec } = await import('../src/features/devices/data/oura.ts');
const { minimumBuildChecker, MINIMUM_BUILD_LIFE_MS } = await import(
  '../src/integrations/app-info/minimum-build.ts'
);

const MINUTE = 60_000;
async function setup(t: { after(fn: () => void): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = await createLocalStorage(db.database);
  const reads: string[] = [];
  let ringAt = Date.now();
  const reader = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async (path: string) => {
      reads.push(path);
      if (path === '/api/oura/ring-battery')
        return { latest: { percent: 8, charging: false, tsMs: ringAt, ageMinutes: 1 } };
      if (path === '/api/oura/connection')
        return { connected: true, scope: null, expiresAt: null, lastDataAt: '2026-01-01T01:00:00Z' };
      return {};
    },
    post: async () => ({}),
  };
  const clock = { now: Date.now() };
  const resources = new WorkoutResources(
    storage.account(reader.origin, reader.userId),
    reader,
    () => clock.now,
  );
  Object.assign(world, {
    reader,
    resources,
    alerts: [],
    storage: { get: async () => null, set: async () => {} },
  });
  return { reads, resources, clock, setRing: (at: number) => (ringAt = at) };
}
const count = (reads: string[], path: string) => reads.filter((read) => read === path).length;
const settle = () => dom.act(async () => void (await dom.wait(20)));
async function comeBack(resources: { refreshVisible(): Promise<unknown> }) {
  // What returning to the foreground does: the app-state change, then the provider's resume read.
  const doc = (globalThis as unknown as { document: Document }).document;
  const Ev = (doc.defaultView as unknown as { Event: typeof Event }).Event;
  const state = (value: string) =>
    Object.defineProperty(doc, 'visibilityState', { value, configurable: true });
  await dom.act(async () => {
    state('hidden');
    doc.dispatchEvent(new Ev('visibilitychange'));
    state('visible');
    doc.dispatchEvent(new Ev('visibilitychange'));
    await resources.refreshVisible();
    await dom.wait(10);
  });
}
function render(children: unknown) {
  return dom.act(async () => {
    dom.root.render(
      dom.h(WorkoutResourcesProvider, { resources: world.resources }, children),
    );
    await dom.wait(20);
  });
}
const unmount = () => dom.act(async () => dom.root.render(null));

test('ring alert on: three returns in a minute send one ring-battery read', async (t) => {
  const { reads, resources } = await setup(t);
  world.storage = { get: async () => JSON.stringify({ enabled: true, level: 20, fired: false }), set: async () => {} };
  await render(dom.h(RingBatteryAlerts));
  await settle();
  for (let i = 0; i < 3; i++) await comeBack(resources);
  assert.equal(count(reads, '/api/oura/ring-battery'), 1);
  await unmount();
});

test('ring alert off: the ring battery is not read by the alert at all', async (t) => {
  const { reads, resources } = await setup(t);
  world.storage = { get: async () => JSON.stringify({ enabled: false, level: 20, fired: false }), set: async () => {} };
  await render(dom.h(RingBatteryAlerts));
  await settle();
  for (let i = 0; i < 3; i++) await comeBack(resources);
  assert.equal(count(reads, '/api/oura/ring-battery'), 0);
  await unmount();
});

test('switching the alert on in Devices starts reading it, and a low reading still alerts', async (t) => {
  const { reads } = await setup(t);
  let saved = JSON.stringify({ enabled: false, level: 20, fired: false });
  world.storage = { get: async () => saved, set: async (_k: string, v: string) => void (saved = v) };
  await render(dom.h(RingBatteryAlerts));
  await settle();
  assert.equal(count(reads, '/api/oura/ring-battery'), 0);
  saved = JSON.stringify({ enabled: true, level: 20, fired: false });
  await dom.act(async () => {
    notifyRingAlertSaved();
    await dom.wait(30);
  });
  assert.equal(count(reads, '/api/oura/ring-battery'), 1);
  assert.equal(world.alerts.length, 1);
  assert.match(world.alerts[0].title, /battery low/i);
  await unmount();
});

test('after a long gap the low battery alerts on the return, as it did before', async (t) => {
  const { reads, resources, clock } = await setup(t);
  world.storage = { get: async () => JSON.stringify({ enabled: true, level: 20, fired: false }), set: async () => {} };
  await render(dom.h(RingBatteryAlerts));
  await settle();
  clock.now += 6 * MINUTE;
  await comeBack(resources);
  assert.equal(count(reads, '/api/oura/ring-battery'), 2, 'a return after the five-minute life reads again');
  await unmount();
});

function Probe({ seen }: { seen: { lastDataAt: string | null }[] }) {
  seen.push(useOuraFeed());
  return null;
}
test('app open for 16 minutes with nothing showing the ring connection: one connection read', async (t) => {
  const { reads } = await setup(t);
  t.mock.timers.enable({ apis: ['setInterval'] });
  const seen: { lastDataAt: string | null }[] = [];
  await render(dom.h(OuraFeedProvider, null, dom.h(Probe, { seen })));
  await settle();
  for (let i = 0; i < 3; i++)
    await dom.act(async () => {
      t.mock.timers.tick(5 * MINUTE + 1000);
      await dom.wait(10);
    });
  assert.equal(count(reads, '/api/oura/connection'), 1);
  assert.equal(seen.at(-1)?.lastDataAt, '2026-01-01T01:00:00Z');
  await unmount();
});

test('the ring connection is read again on a return only once it is older than five minutes', async (t) => {
  const { reads, resources, clock } = await setup(t);
  await render(dom.h(OuraFeedProvider, null, dom.h(Probe, { seen: [] })));
  await settle();
  clock.now += 2 * MINUTE;
  await comeBack(resources);
  assert.equal(count(reads, '/api/oura/connection'), 1);
  clock.now += 4 * MINUTE;
  await comeBack(resources);
  assert.equal(count(reads, '/api/oura/connection'), 2);
  await unmount();
});

test('connecting or disconnecting the ring shows at once: the Devices screen reads the view again', async (t) => {
  const { reads, resources } = await setup(t);
  await render(dom.h(OuraFeedProvider, null, dom.h(Probe, { seen: [] })));
  await settle();
  await dom.act(async () => {
    await resources.load(ouraConnectionSpec, true);
  });
  assert.equal(count(reads, '/api/oura/connection'), 2);
  await unmount();
});

test('/api/version is asked at most once per 30 minutes; a cold start asks at once', async () => {
  let now = 1_000;
  let asks = 0;
  const answers: { answered: boolean; minimum: number | null }[] = [
    { answered: true, minimum: 12 },
  ];
  const make = () =>
    minimumBuildChecker(async () => {
      asks++;
      return answers[0];
    }, () => now);
  const check = make();
  assert.equal(await check(), 12);
  now += 10 * MINUTE;
  assert.equal(await check(), 12);
  assert.equal(asks, 1, 'a second return inside 30 minutes sends nothing');
  now += MINIMUM_BUILD_LIFE_MS;
  await check();
  assert.equal(asks, 2);
  await make()();
  assert.equal(asks, 3, 'a cold start has no answer and asks at once');
});

test('a "too old" answer keeps showing when the next ask fails, and a failure is asked again', async () => {
  let now = 1_000;
  let next: { answered: boolean; minimum: number | null } = { answered: true, minimum: 99 };
  let asks = 0;
  const check = minimumBuildChecker(async () => {
    asks++;
    return next;
  }, () => now);
  assert.equal(await check(), 99);
  now += 31 * MINUTE;
  next = { answered: false, minimum: null };
  assert.equal(await check(), 99, 'the held minimum still shows');
  await check();
  assert.equal(asks, 3, 'a failed ask is not remembered');
  next = { answered: true, minimum: null };
  assert.equal(await check(), null);
  await check();
  assert.equal(asks, 4, 'an answer of no minimum is remembered');
});

// Item 2.1: Appearance reads the accent from the same answer Home reads.
function preferencesWorld(t: { after(fn: () => void): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const requests: string[] = [];
  const reader = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async (path: string) => {
      requests.push(path);
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { brandTheme: 'green' };
    },
    post: async () => ({}),
    patch: async (_path: string, body: unknown) => body,
  };
  return { db, reader, requests };
}
test('six minutes away, then a return: Home and Appearance share one preferences request', async (t) => {
  const { db, reader, requests } = preferencesWorld(t);
  const storage = await createLocalStorage(db.database);
  let now = 1_000_000;
  const realNow = Date.now;
  Date.now = () => now;
  t.after(() => void (Date.now = realNow));
  const appearance = new AppearancePreferences(storage.device());
  await appearance.load();
  await appearance.attachAccount(reader);
  const home = new HomeStore(storage.account(reader.origin, reader.userId), reader, () => crypto.randomUUID(), () => {}, () => now);
  await home.initialize();
  await home.refresh('preferences', '2026-01-01');
  now += 6 * MINUTE;
  requests.length = 0;
  await Promise.all([appearance.syncAccount(), home.refresh('preferences', '2026-01-01')]);
  assert.equal(requests.length, 1);
  await appearance.syncAccount();
  assert.equal(requests.length, 1, 'a further return inside five minutes sends nothing');
});
test('a pick in Settings shows at once and reaches the account; the saved accent paints before any answer', async (t) => {
  const { db, reader } = preferencesWorld(t);
  const storage = await createLocalStorage(db.database);
  const first = new AppearancePreferences(storage.device());
  await first.load();
  first.setBrand('blue' as never);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const cold = new AppearancePreferences(storage.device());
  await cold.load();
  assert.equal(cold.getSnapshot().brand, 'blue', 'cold start paints the saved accent with no network');
  const patches: unknown[] = [];
  const signedIn = { ...reader, patch: async (_p: string, body: unknown) => (patches.push(body), body) };
  await cold.attachAccount(signedIn);
  cold.setBrand('purple' as never);
  await cold.syncAccount();
  assert.equal(cold.getSnapshot().brand, 'purple');
  assert.deepEqual(patches, [{ brandTheme: 'purple', brandHue: null }]);
});
test('a preferences write through the resource layer drops the shared answer, so the next reader asks again', async (t) => {
  const { db, reader, requests } = preferencesWorld(t);
  const storage = await createLocalStorage(db.database);
  const { sharedGet } = await import('../src/core/sync/SharedRead.ts');
  const resources = new WorkoutResources(storage.account(reader.origin, reader.userId), reader as never, Date.now);
  await sharedGet(reader, '/api/user/preferences', 5 * MINUTE);
  assert.equal(requests.length, 1);
  // The weight band in Nutrition saves this way, not through Home or Appearance.
  await resources.write('PATCH', '/api/user/preferences', { weightBandPctPerWeek: null }, ['/api/user/preferences']);
  requests.length = 0;
  await sharedGet(reader, '/api/user/preferences', 5 * MINUTE);
  assert.equal(count(requests, '/api/user/preferences'), 1, 'the answer from before the write is not reused');
});
test('switching the ring alert off forgets the announced spell; other changes keep it', async () => {
  const { changeRingAlert } = await import('../src/features/devices/data/ring-battery.ts');
  const fired = { enabled: true, level: 20, fired: true } as const;
  assert.deepEqual(changeRingAlert(fired, { enabled: false }), { enabled: false, level: 20, fired: false });
  assert.deepEqual(changeRingAlert(fired, { level: 30 }), { enabled: true, level: 30, fired: true });
  assert.deepEqual(changeRingAlert({ ...fired, enabled: false }, { enabled: true }), { enabled: true, level: 20, fired: true });
});
test('Home on the pacer\'s per-queue connection still shares the preferences read with Appearance', async (t) => {
  // HomeProvider hands HomeStore a wrapper around the account connection (#4469); Appearance holds
  // the bare one. They are one connection: one request, and a Home write drops the answer for both.
  const { queueConnection } = await import('../src/core/sync/UploadPacer.ts');
  const { sharedGet } = await import('../src/core/sync/SharedRead.ts');
  const { db, reader, requests } = preferencesWorld(t);
  const storage = await createLocalStorage(db.database);
  let now = 1_000_000;
  const realNow = Date.now;
  Date.now = () => now;
  t.after(() => void (Date.now = realNow));
  const appearance = new AppearancePreferences(storage.device());
  await appearance.load();
  await appearance.attachAccount(reader);
  const queued = queueConnection(reader as never, 'home') as typeof reader;
  assert.notEqual(queued, reader, 'the store really holds a wrapper');
  const home = new HomeStore(storage.account(reader.origin, reader.userId), queued, () => crypto.randomUUID(), () => {}, () => now);
  await home.initialize();
  await home.refresh('preferences', '2026-01-01');
  now += 6 * MINUTE;
  requests.length = 0;
  await Promise.all([appearance.syncAccount(), home.refresh('preferences', '2026-01-01')]);
  assert.equal(requests.length, 1, 'one request for both');
  const { dropSharedRead } = await import('../src/core/sync/SharedRead.ts');
  dropSharedRead(queued, '/api/user/preferences');
  requests.length = 0;
  await sharedGet(reader, '/api/user/preferences', 5 * MINUTE);
  assert.equal(requests.length, 1, 'a drop through the wrapper is a drop for the bare connection');
});
