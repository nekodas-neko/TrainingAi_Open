// #5090 review: saved training days from an earlier day cannot know what was trained since on the web,
// so they name no break. The REAL resources, provider and hook. Made-up days.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { sqliteFixture } from './storage-fixture.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

const provider = here('../../src/features/workouts/data/WorkoutDataProvider.tsx');
const hook = here('../../src/features/home/data/useAfterBreak.ts');
const stubs = here('./after-break-stubs-5090.ts');
const dom = await loadDom([
  {
    from: provider,
    to: here('./reads-on-return-stubs.ts'),
    specifiers: ['expo-crypto', '../../account/AccountProvider',
      '../../../core/storage/StorageProvider', '../WorkoutProvider'],
  },
  {
    from: hook,
    to: stubs,
    specifiers: ['../../workouts/WorkoutProvider', '../../workouts/logging/WorkoutJournalProvider',
      '../../health/data/HealthDataProvider'],
  },
]);
const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { WorkoutResourcesProvider } = await import(provider);
const { useAfterBreak } = await import(hook);
const { world } = await import(stubs);

const session = { id: 's1', exercises: [], planPhase: 'accumulation', isBaseline: false, lastTrained: null };
const model = { kind: 'session', action: 'start', session };
const noon = (day: string) => Date.parse(`${day}T02:00:00Z`);

test('saved on day 1, trained elsewhere on day 15, opened offline on day 19: nothing is said', async (t) => {
  const db = sqliteFixture();
  // A failed assertion must not leave the provider's retry timer running.
  t.after(() => dom.act(async () => dom.root.render(null)));
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'u1');
  world.catalog = { program: { phaseMode: 'ai_dynamic', sessions: [session] } };
  world.workouts = [{ status: 'completed', completedAt: noon('2026-03-01') }];
  let online = true;
  let clock = 0;
  const connection = {
    origin: 'https://example.com', userId: 'u1', timezone: 'Australia/Brisbane',
    post: async () => ({}),
    get: async (path: string, query?: Record<string, string>) => {
      if (!online) throw new TypeError('offline');
      if (path === '/api/calendar-data') {
        return { trainedDays: {}, activityDays: {},
          completedDays: query?.month === '3' ? { '2026/03/01': ['Push'] } : {} };
      }
      return path === '/api/streak-data' ? { trainedDays: {} } : [];
    },
  };
  let said: number | null = null;
  function Probe() {
    said = useAfterBreak(model as never, { sick: false, alreadyChanged: false }).days;
    return null;
  }
  async function openOn(day: string, connected: boolean) {
    await dom.act(async () => dom.root.render(null));
    world.today = day;
    online = connected;
    clock = noon(day);
    const resources = new WorkoutResources(storage, connection, () => clock);
    await dom.act(async () =>
      dom.root.render(
        dom.h(WorkoutResourcesProvider, { resources, key: day + connected }, dom.h(Probe, {}))));
    await dom.act(async () => dom.wait(200));
    resources.flushWrites();
    await dom.act(async () => dom.wait(200));
    return said;
  }

  assert.equal(await openOn('2026-03-01', true), null, 'trained today');
  assert.equal(await openOn('2026-03-19', false), null, 'saved 18 days ago, offline');
  assert.equal(await openOn('2026-03-19', true), 18, 'read today');
  assert.equal(await openOn('2026-03-19', false), 18, 'offline again the same day, from the copy read today');
  assert.equal(await openOn('2026-03-20', false), null, 'yesterday is not today');
});

test('a copy read late yesterday, still within its time, is read again after midnight', async (t) => {
  const db = sqliteFixture();
  t.after(() => dom.act(async () => dom.root.render(null)));
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'u1');
  world.catalog = { program: { phaseMode: 'ai_dynamic', sessions: [session] } };
  world.workouts = [];
  let clock = Date.parse('2026-03-19T13:50:00Z'); // 23:50 on the 19th in Brisbane
  const connection = {
    origin: 'https://example.com', userId: 'u1', timezone: 'Australia/Brisbane',
    post: async () => ({}),
    get: async (path: string, query?: Record<string, string>) => {
      if (path === '/api/calendar-data') {
        return { trainedDays: {}, activityDays: {},
          completedDays: query?.month === '3' ? { '2026/03/01': ['Push'] } : {} };
      }
      return path === '/api/streak-data' ? { trainedDays: {} } : [];
    },
  };
  let said: number | null = null;
  function Probe() {
    said = useAfterBreak(model as never, { sick: false, alreadyChanged: false }).days;
    return null;
  }
  const resources = new WorkoutResources(storage, connection, () => clock);
  const render = async (day: string) => {
    world.today = day;
    await dom.act(async () =>
      dom.root.render(dom.h(WorkoutResourcesProvider, { resources }, dom.h(Probe, {}))));
    await dom.act(async () => dom.wait(200));
    return said;
  };
  assert.equal(await render('2026-03-19'), 18);
  clock = Date.parse('2026-03-19T14:10:00Z'); // ten past midnight: nothing has expired yet
  assert.equal(await render('2026-03-20'), 19);
});
