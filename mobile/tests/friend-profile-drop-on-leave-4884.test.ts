import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4884: a friend's profile is never saved, so leaving it must drop the copy held in memory. These run the
// real resource layer and the real hooks; the figures and names are made up.
const stubs = here('./tonight-lifts-real-hook-stubs.ts');
const dom = await loadDom([
  { from: here('../../src/features/workouts/data/WorkoutDataProvider.tsx'), to: stubs, specifiers: ['../../account/AccountProvider', '../../../core/storage/StorageProvider', '../WorkoutProvider', 'expo-crypto', '../../../core/sync/resume'] },
]);
const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { WorkoutResourcesProvider } = await import('../src/features/workouts/data/WorkoutDataProvider.tsx');
const { FriendProfileProbe } = await import('./fixtures/friend-profile-probe-4884.tsx');

const ID = '00000000-0000-4000-8000-000000000042';
const doc = () => (globalThis as any).document as Document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(30));
const profile = (name: string, level: number, trophies: string[]) => ({
  id: ID, displayName: name, name, avatar: null, friendCode: null, equippedTitle: null, level, levelLabel: 'L', xp: 1, currentLevelXp: 0, nextLevelXp: 2,
  lifetimeSessions: 1, lifetimeVolumeKg: 1, bestStreak: 1, totalDistanceKm: 1, trophyCase: trophies, unlockedAchievementIds: [], achievements: [],
});

beforeEach(() => mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17, 12, 0, 0) }));
afterEach(() => mock.timers.reset());
after(async () => { await dom.act(async () => dom.root.render(null)); });

test('leaving a friend\'s profile and coming back paints none of the last visit, and nothing is saved', async () => {
  let answer: unknown = profile('Aaa Sam', 7, ['gold-cup']);
  let hold: ((v: unknown) => void) | null = null;
  let reads = 0;
  const connection: any = {
    origin: 'https://x.test', userId: 'u1', timezone: 'UTC',
    get: (path: string) => {
      if (path !== `/api/profile/${ID}`) return Promise.reject(new Error('no answer ' + path));
      reads++;
      if (reads > 1) return new Promise((resolve) => { hold = resolve; });
      return Promise.resolve(answer);
    },
    post: async () => { throw new Error('offline'); },
  };
  const disk = new Map<string, string>();
  const writes: string[] = [];
  const storage = {
    get: async (k: string) => disk.get(k) ?? null,
    set: async (k: string, v: string) => (writes.push(k), void disk.set(k, v)),
    remove: async (k: string) => void disk.delete(k),
    keys: async (prefix: string) => [...disk.keys()].filter((k) => k.startsWith(prefix)),
  };
  const res = new WorkoutResources(storage as any, connection, () => Date.now(), () => 'x');
  const el = (show: boolean) => dom.h(WorkoutResourcesProvider as any, { resources: res }, show ? dom.h(FriendProfileProbe as any, { userId: ID }) : null);
  await dom.act(async () => dom.root.render(el(true))); await settle();
  assert.match(text(), /Aaa Sam L7 gold-cup/);
  await dom.act(async () => dom.root.render(el(false))); await settle();
  answer = profile('Bbb Priya', 9, ['silver-cup']);
  await dom.act(async () => dom.root.render(el(true))); await settle();
  assert.equal(text(), 'empty', 'the old profile and trophies do not paint while the new read is pending');
  assert.equal(reads, 2, 'the profile is read again');
  await dom.act(async () => { hold!(answer); }); await settle();
  assert.match(text(), /Bbb Priya L9 silver-cup/);
  assert.ok(!writes.some((k) => k.includes('profile')), 'a friend profile is never written to the phone');
});

test('FriendProfileScreen uses the shared drop-on-leave hook, and the Trial hook shares it', () => {
  const screen = readFileSync(new URL('../src/features/social/screens/FriendProfileScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /useDropOnLeave\(profileSpec\)/);
  const trial = readFileSync(new URL('../src/features/trials/data/useTrialResource.ts', import.meta.url), 'utf8');
  assert.match(trial, /useDropOnLeave\(spec, /);
});
