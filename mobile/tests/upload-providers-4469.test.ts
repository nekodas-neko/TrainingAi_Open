// #4469: the seven queue providers, mounted for real under react-dom in jsdom, with real stores. Each
// is driven through its 60 s timer, a return to the app and an unmount, so a provider that skips the
// pacer, calls `sync()` directly on resume, or loses its cleanup fails here. Everything a provider
// imports besides the stores, React and the pacer is a stand-in made from the names it imports.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { here, loadDom, type Redirect } from './fixtures/dom-harness.ts';
import { ApiError } from '../src/features/account/api/client.ts';
import { pacedPush, uploadPacer } from '../src/core/sync/UploadPacer.ts';
import { HealthStore } from '../src/features/health/data/HealthStore.ts';
import { HomeStore } from '../src/features/home/data/HomeStore.ts';
import { ActivityStore } from '../src/features/activities/data/ActivityStore.ts';
import { NutritionStore } from '../src/features/nutrition/data/NutritionStore.ts';
import { HistoryOutbox } from '../src/features/workouts/data/HistoryOutbox.ts';

type Spy = { calls: unknown[] };
const spies = new Map<string, Spy>();
const counted = new WeakSet<object>();
// Each store is caught as the provider initialises it, and its `sync` (a method on some stores, an
// arrow field on others) is replaced on that one instance by a counter that calls the original.
function spyOn(name: string, proto: { initialize?: (...args: unknown[]) => unknown }) {
  const spy: Spy = { calls: [] };
  spies.set(name, spy);
  const initialize = proto.initialize!;
  proto.initialize = function (this: { sync: (...args: unknown[]) => unknown }, ...args: unknown[]) {
    const sync = this.sync;
    this.sync = (...a: unknown[]) => {
      spy.calls.push(this);
      return sync.apply(this, a);
    };
    return initialize.apply(this, args);
  };
}
spyOn('health', HealthStore.prototype as never);
spyOn('home', HomeStore.prototype as never);
spyOn('activities', ActivityStore.prototype as never);
spyOn('nutrition', NutritionStore.prototype as never);
spyOn('history', HistoryOutbox.prototype as never);
// These two stores keep `initialize` in an arrow field, so they are read from the context instead.
spies.set('training', { calls: [] });
spies.set('journal', { calls: [] });
function countSyncs(name: string, store: { sync: (...args: unknown[]) => unknown }) {
  const spy = spies.get(name)!;
  const sync = store.sync;
  store.sync = (...a: unknown[]) => {
    spy.calls.push(store);
    return sync.apply(store, a);
  };
}

// What the stand-ins answer. A provider's own hooks read these.
const resumes: (() => void)[] = [];
let answer: 'ok' | '503' = 'ok';
const reader = {
  origin: 'https://example.com',
  userId: 'user-1',
  timezone: 'Australia/Brisbane',
  get: async () => ({}),
  post: (path: string) =>
    // What the session does around the push route.
    pacedPush(async () => {
      if (answer === '503') throw new ApiError(503, undefined, undefined, path);
      return { processed: 0, errors: [] };
    }, uploadPacer),
  patch: async () => ({}),
};
const memory = () => {
  const values = new Map<string, string>();
  return {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
  };
};
const quiet = () => () => {};
Object.assign(globalThis, {
  __stubs: {
    useAccountContext: () => ({ dataReader: reader }),
    useLocalStorage: () => ({ account: () => memory() }),
    useWorkoutContext: () => ({ timezone: 'Australia/Brisbane', invalidate: () => {} }),
    useWorkoutResources: () => null,
    useWorkoutDraft: () => ({ value: { region: 'AU' }, setValue: () => {} }),
    useHomeState: () => ({ preferences: {}, store: null }),
    useConnectivityProbe: () => {},
    randomUUID: () => globalThis.crypto.randomUUID(),
    onResume: (listener: () => void) => {
      resumes.push(listener);
      return { remove: () => void resumes.splice(resumes.indexOf(listener), 1) };
    },
    healthChanged: quiet,
    homeChanged: quiet,
    activityChanged: quiet,
    reloadDayOnReconnect: () => ({ remove() {} }),
    nutritionChangeRelay: () => ({ notify() {}, flush() {} }),
  },
});

const providers: { name: string; file: string; component: string }[] = [
  { name: 'health', file: 'health/data/HealthDataProvider.tsx', component: 'HealthDataProvider' },
  { name: 'home', file: 'home/data/HomeProvider.tsx', component: 'HomeProvider' },
  { name: 'activities', file: 'activities/data/ActivityProvider.tsx', component: 'ActivityProvider' },
  { name: 'nutrition', file: 'nutrition/data/NutritionProvider.tsx', component: 'NutritionProvider' },
  { name: 'history', file: 'workouts/data/HistoryQueueProvider.tsx', component: 'HistoryQueueProvider' },
  { name: 'journal', file: 'workouts/logging/WorkoutJournalProvider.tsx', component: 'WorkoutJournalProvider' },
  { name: 'training', file: 'workouts/data/WorkoutDataProvider.tsx', component: 'WorkoutDataProvider' },
];
const real = /(^react$|^zod$|^@trainingai\/shared\/|UploadPacer$|\/(HealthStore|HomeStore|ActivityStore|NutritionStore|HistoryOutbox|WorkoutJournalStore|WorkoutResources|TrainingStore)(\.ts)?$)/;
const dir = (file: string) => fileURLToPath(new URL(`../src/features/${file}`, import.meta.url));
function redirectsFor(file: string): Redirect[] {
  const source = readFileSync(dir(file), 'utf8');
  const byModule = new Map<string, Set<string>>();
  for (const match of source.matchAll(/import\s+(?!type\b)([^;]*?)\s+from\s+'([^']+)'/g)) {
    const [, clause, spec] = match;
    if (real.test(spec) || spec === 'react-native') continue;
    const names = byModule.get(spec) ?? new Set<string>();
    for (const part of clause.replace(/[{}]/g, ',').split(',')) {
      const name = part.trim();
      if (!name || name.startsWith('type ')) continue;
      names.add(name.split(/\s+as\s+/)[0].trim());
    }
    byModule.set(spec, names);
  }
  // A permissive stand-in for a hook or helper no test of this provider reads: callable, and every
  // property of it is the same again.
  const body = `const o = globalThis.__stubs ?? {};
const P = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : P), apply: () => P, construct: () => P });
`;
  return [...byModule].map(([spec, names]) => ({
    from: here(`../../src/features/${file}`),
    specifiers: [spec],
    to: `data:text/javascript,${encodeURIComponent(
      body + [...names].map((n) => `export const ${n} = o.${n} ?? P;`).join('\n'),
    )}`,
  }));
}
const dom = await loadDom(providers.flatMap((p) => redirectsFor(p.file)));
const modules: Record<string, Record<string, unknown>> = {};
for (const p of providers) modules[p.name] = await import(here(`../../src/features/${p.file}`));

const unmount = () => dom.act(async () => dom.root.render(null));
const START = Date.parse('2026-10-10T02:00:00Z');
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
};

for (const p of providers) {
  test(`${p.name}: the real provider's timer, return to the app, attribution and unmount go through the pacer`, async (t) => {
    t.after(async () => {
      await unmount(); // a failed run must not leave this provider mounted for the next
      mock.timers.reset();
      uploadPacer.reset();
    });
    mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: START });
    uploadPacer.reset();
    answer = 'ok';
    resumes.length = 0;
    const spy = spies.get(p.name)!;
    spy.calls.length = 0;
    const Provider = modules[p.name][p.component];
    const grab: Record<string, () => { sync: () => unknown } | undefined> = {
      journal: () => (modules.journal.useWorkoutJournal as () => { controller: never })().controller,
      training: () => (modules.training.useWorkoutResources as () => { changes: never } | null)()?.changes,
    };
    function Capture() {
      const store = grab[p.name]?.();
      if (store && !counted.has(store)) {
        counted.add(store);
        countSyncs(p.name, store as never);
      }
      return null;
    }
    await dom.act(async () => dom.root.render(dom.h(Provider as never, null, grab[p.name] ? dom.h(Capture) : null)));
    await settle();
    const count = () => spy.calls.length;
    assert.ok(count() >= 0);
    assert.ok(resumes.length >= 1, 'the provider listens for a return');

    // 1. The 60 s timer is gated by a wait on this queue, and not by another queue's.
    uploadPacer.failed('some-other-queue');
    let before = count();
    mock.timers.tick(60_000);
    await settle();
    assert.ok(count() - before >= 1, "another queue's wait does not hold this timer");
    // A wait longer than the timer's minute, so the 60 s tick lands inside it: a timer that called
    // the store directly would upload here.
    uploadPacer.failed(p.name, 90_000);
    before = count();
    mock.timers.tick(60_000);
    await settle();
    assert.equal(count() - before, 0, 'the timer skips while this queue waits');
    uploadPacer.reset();
    mock.timers.tick(60_000);
    await settle();
    assert.ok(count() - before >= 1, 'and tries again when the wait is over');

    // 2. A return to the app: one attempt through the pacer, not a direct sync.
    uploadPacer.reset();
    before = count();
    for (const resume of [...resumes]) resume();
    await settle();
    const first = count() - before;
    assert.ok(first >= 1, 'a return tries the queue');
    for (const resume of [...resumes]) resume();
    await settle();
    assert.equal(count() - before, first, 'a second return a moment later does not');
    uploadPacer.failed(p.name, 200_000);
    mock.timers.tick(61_000); // the 60 s timer skips; the last attempt is now a minute old
    await settle();
    before = count();
    for (const resume of [...resumes]) resume();
    await settle();
    assert.ok(count() - before >= 1, 'a return tries even inside a long wait');

    // 3. The store's pushes are this queue's: a 503 holds this queue only.
    uploadPacer.reset();
    answer = '503';
    const store = spy.calls.at(-1) as Record<string, unknown>;
    const connection = Object.values(store).find(
      (v) => typeof (v as { post?: unknown } | null)?.post === 'function',
    ) as typeof reader;
    assert.ok(connection, 'the store holds a connection');
    await connection.post('/api/sync/push').catch(() => {});
    assert.equal(uploadPacer.waiting(p.name), true, 'the failure counts against this queue');
    for (const other of providers.filter((o) => o.name !== p.name)) {
      assert.equal(uploadPacer.waiting(other.name), false, `and not against ${other.name}`);
    }

    // 4. The wake-up runs a queue that is mounted, and not one that is unmounted.
    answer = 'ok';
    mock.timers.tick(61_000);
    uploadPacer.reset();
    uploadPacer.failed(p.name, 120_000);
    before = count();
    mock.timers.tick(120_000);
    await settle();
    assert.ok(count() - before >= 1, 'a wake-up reaches the mounted queue');
    await unmount();
    uploadPacer.reset();
    mock.timers.tick(61_000);
    uploadPacer.failed(p.name, 120_000);
    before = count();
    mock.timers.tick(PACER_FAR);
    await settle();
    assert.equal(count() - before, 0, 'nothing reaches an unmounted queue: the timer and the wake-up are gone');
    assert.equal(resumes.length, 0, 'and the return listener is removed');
  });
}
const PACER_FAR = 600_000;
after(() => {
  mock.timers.reset();
  uploadPacer.reset();
});
