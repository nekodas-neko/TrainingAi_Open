import assert from 'node:assert/strict';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { shiftDateStr } from '@trainingai/shared/date-utils';

// #4865 review round 1: Zones by kind of day holds its zone minutes in memory only, so leaving the screen must drop
// them. These run the real resource layer; trials-zones-by-day-4865.test.ts stubs the data hook. Made-up figures.
const stubs = here('./tonight-lifts-real-hook-stubs.ts');
const src = (f: string) => here(`../../src/features/${f}`);
const UI = '../../../shared/ui';
const dom = await loadDom([
  ...['screens/ZonesTrialScreen.tsx', 'components/useZonesByDayTab.tsx', 'components/useZoneSourcesTab.tsx'].map((file) => ({
    from: src(`trials/${file}`),
    to: stubs,
    specifiers: [UI, '../../../shared/theme/ThemeProvider', '../../workouts/WorkoutProvider', '../data/useTrials', '../components/TrialOff'],
  })),
  { from: src('workouts/data/WorkoutDataProvider.tsx'), to: stubs, specifiers: ['../../account/AccountProvider', '../../../core/storage/StorageProvider', '../WorkoutProvider', 'expo-crypto', '../../../core/sync/resume'] },
]);
const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { WorkoutResourcesProvider } = await import('../src/features/workouts/data/WorkoutDataProvider.tsx');
const { ZonesTrialScreen } = await import('../src/features/trials/screens/ZonesTrialScreen.tsx');
const { ctl } = await import('./fixtures/tonight-lifts-real-hook-stubs.ts');

const doc = () => (globalThis as any).document as Document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(30));
const sec = (z12: number, z345: number) => [z12 * 30, z12 * 30, z345 * 20, z345 * 20, z345 * 20];
// UTC, Thursday 17 Dec 2026: the window is 24 Sep to 16 Dec.
const days = (z12: number) => Array.from({ length: 84 }, (_, i) => ({ day: shiftDateStr('2026-09-24', i), seconds: sec(z12, 10) }));
const profile = { maxHr: 188, restingHr: 52 };

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 12, 0, 0) });
});
afterEach(() => {
  mock.timers.reset();
});
after(async () => {
  await dom.act(async () => dom.root.render(null));
});

test('leaving and coming back reads the zone minutes again and paints no old figures first', async () => {
  const log: string[] = [];
  let zoneAnswer: unknown = { profile, hasHrSource: true, days: days(40) };
  let hold: { resolve: (v: unknown) => void } | null = null;
  const connection: any = {
    origin: 'https://x.test', userId: 'u1', timezone: 'UTC',
    get: (path: string) => {
      log.push(path);
      if (path === '/api/zone-minutes') {
        if (hold === null && log.filter((p) => p === path).length > 1) return new Promise((resolve) => { hold = { resolve }; });
        return Promise.resolve(zoneAnswer);
      }
      if (path === '/api/trials/lifting-sessions') return Promise.resolve({ sessions: [] });
      if (path === '/api/activity-logs') return Promise.resolve({ activityLogs: [] });
      return Promise.reject(new Error('no answer ' + path));
    },
    post: async () => { throw new Error('offline'); },
  };
  const disk = new Map<string, string>();
  const storage = {
    get: async (k: string) => disk.get(k) ?? null,
    set: async (k: string, v: string) => void disk.set(k, v),
    remove: async (k: string) => void disk.delete(k),
    keys: async (prefix: string) => (await new Promise((r) => setTimeout(r, 20)), [...disk.keys()].filter((k) => k.startsWith(prefix))),
  };
  const res = new WorkoutResources(storage as any, connection, () => Date.now(), () => '00000000-0000-4000-8000-000000000777');
  const el = (show = true) => dom.h(WorkoutResourcesProvider as any, { resources: res }, show ? dom.h(ZonesTrialScreen as any, { onBack: () => {} }) : null);
  ctl.gate = 'on';

  await dom.act(async () => dom.root.render(el())); await settle();
  assert.match(text(), /40 min in zones 1 to 2/, 'the first visit paints its figures');
  assert.equal(log.filter((p) => p === '/api/zone-minutes').length, 1);

  await dom.act(async () => dom.root.render(el(false))); await settle();
  zoneAnswer = { profile, hasHrSource: true, days: days(25) };
  await dom.act(async () => dom.root.render(el())); await settle();
  assert.equal(log.filter((p) => p === '/api/zone-minutes').length, 2, 'the zone minutes are read again on the same day');
  assert.doesNotMatch(text(), /40 min in zones 1 to 2/, 'the last visit’s figures are not painted while the new read is out');

  hold!.resolve(zoneAnswer); await settle();
  assert.match(text(), /25 min in zones 1 to 2/);
  assert.ok(![...disk.keys()].some((k) => k.includes('zone-minutes')), 'nothing of it is saved');

  // The other tab has read nothing until it is opened.
  const theirs = () => log.filter((p) => p === '/api/hr-profile' || p === '/api/sleep-sessions' || p === '/api/body-metadata');
  assert.deepEqual(theirs(), []);
  await dom.act(async () => void [...doc().querySelectorAll('button')].find((b) => b.textContent === 'Where they come from')!.click());
  await settle();
  assert.deepEqual([...new Set(theirs())].sort(), ['/api/body-metadata', '/api/hr-profile', '/api/sleep-sessions']);
});
