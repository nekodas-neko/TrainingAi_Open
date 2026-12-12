import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

// `resume.ts` imports react-native; swap it for the stub, as the #3923 wiring test does.
const resume = new URL('../src/core/sync/resume.ts', import.meta.url).href;
const stub = new URL('./fixtures/app-state-stub.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === resume && (specifier === 'react-native' || specifier === 'react'))
      return { url: stub, shortCircuit: true };
    return next(specifier, context);
  },
});
const { connectivity, RECONNECT_MIN_GAP_MS } = await import('../src/core/sync/Connectivity.ts');
const { dayKinds, reloadDayOnReconnect } = await import(
  '../src/features/nutrition/data/reconnect.ts'
);
const { date, setup, mealType, rice } = await import('./nutrition-fixture-4427.ts');

// #4594: the red "Nutrition records unavailable" mark stayed after the phone was back online.
const down = () => new TypeError('Network request failed');
let clock = Date.now();
const realNow = Date.now;
Date.now = () => clock;
test.after(() => {
  Date.now = realNow;
});
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

function offlineDay(startOffline = true) {
  const s = setup();
  const live = s.connection.get;
  let offline = startOffline;
  s.connection.get = async (path: string, query?: Record<string, string>) => {
    if (offline) {
      connectivity.failed(down());
      throw down();
    }
    connectivity.reached();
    return live(path, query);
  };
  return {
    ...s,
    offline() {
      offline = true;
    },
    online() {
      offline = false;
      clock += RECONNECT_MIN_GAP_MS;
    },
  };
}
const sheetKinds = ['logs', 'mealStatuses', 'answers', 'checkin'] as const;
const errored = (s: { store: { getSnapshot(): { errors: Record<string, string> } } }) =>
  Object.keys(s.store.getSnapshot().errors).sort();

async function openOffline() {
  const s = offlineDay();
  await s.store.initialize();
  for (const kind of dayKinds) await s.store.refresh(kind, date);
  return s;
}

test('offline, every kind of the day carries a refresh error', async () => {
  const s = await openOffline();
  assert.equal(errored(s).length, dayKinds.length);
});

test('back online, the connection return reloads the day and the errors clear', async () => {
  const s = await openOffline();
  const listener = reloadDayOnReconnect(s.store, date);
  s.online();
  connectivity.failed(down());
  connectivity.reached();
  await settle();
  listener.remove();
  assert.deepEqual(errored(s), [], 'errors left: ' + errored(s).join(', '));
});

test('back online, a pull to refresh reads the four views again', async () => {
  const s = await openOffline();
  s.online();
  await Promise.all(dayKinds.map((k) => s.store.refresh(k, date, true)));
  assert.deepEqual(errored(s), []);
});

// The status sheet lists the errors of every day's keys, but reconnect, pull and Retry read one
// day. Another screen (the weekly view, the energy views) reads other days, and their errors stayed.
const otherDays = ['2026-10-09', '2026-10-10'];
async function openOfflineWithOtherDays() {
  const s = await openOffline();
  for (const day of otherDays) {
    for (const kind of sheetKinds) await s.store.refresh(kind, day);
  }
  assert.ok(errored(s).includes('logs:' + otherDays[0]));
  return s;
}

test('reconnect re-reads the days other screens read, not only the one in view', async () => {
  const s = await openOfflineWithOtherDays();
  const listener = reloadDayOnReconnect(s.store, date);
  s.online();
  connectivity.failed(down());
  connectivity.reached();
  await settle();
  listener.remove();
  assert.deepEqual(errored(s), [], 'errors left: ' + errored(s).join(', '));
});

test('a pull and Retry re-read every view that failed, whatever its day', async () => {
  const s = await openOfflineWithOtherDays();
  s.online();
  await s.store.refreshAll(date, true);
  assert.deepEqual(errored(s), [], 'errors left: ' + errored(s).join(', '));
});

test('nothing logged offline is lost or sent twice when the views are read again', async () => {
  const s = offlineDay(false);
  await s.open();
  s.offline();
  const post = s.connection.post;
  s.connection.post = async () => {
    connectivity.failed(down());
    throw down();
  };
  await s.store.logFoods([{ ...rice, quantityMultiplier: 1 }], date, mealType.id);
  await settle();
  for (const kind of dayKinds) await s.store.refresh(kind, date, true);
  for (const day of otherDays) await s.store.refresh('logs', day, true);
  assert.equal(s.pushes(), 0, 'offline: nothing sent');
  assert.ok(errored(s).length > 0);
  s.connection.post = post;
  s.online();
  connectivity.failed(down());
  connectivity.reached();
  await s.store.refreshAll(date, true);
  await s.store.sync();
  await settle();
  assert.equal(s.logs.filter((l) => l.date === date).length, 1, 'one log on the server');
  assert.equal(new Set(s.sentIds).size, s.sentIds.length, 'no change sent twice');
  assert.equal(s.store.getSnapshot().operations.length, 0, 'nothing left waiting');
  assert.deepEqual(errored(s), []);
});
