import assert from 'node:assert/strict';
import { afterEach, beforeEach, after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// Crew totals reads each friend's lifts through the real Trial hook and the real data layer; only the server is a stub.
// A friend's lifts are never saved, so leaving the screen must drop the copy held in memory (#4874, modelled on #4884).
// The figures and names are made up.
const stubs = here('./tonight-lifts-real-hook-stubs.ts');
const dom = await loadDom([
  { from: here('../../src/features/workouts/data/WorkoutDataProvider.tsx'), to: stubs, specifiers: ['../../account/AccountProvider', '../../../core/storage/StorageProvider', '../WorkoutProvider', 'expo-crypto', '../../../core/sync/resume'] },
]);
const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { WorkoutResourcesProvider } = await import('../src/features/workouts/data/WorkoutDataProvider.tsx');
const { CrewLiftsProbe } = await import('./fixtures/crew-friend-lifts-probe.tsx');

const ID = '00000000-0000-4000-8000-000000000042';
const doc = () => (globalThis as any).document as Document;
const text = () => doc().getElementById('root')!.textContent ?? '';
const settle = () => dom.act(async () => dom.wait(30));
const lifts = (kg: number) => ({ lifts: [{ exerciseId: 'sq', exerciseName: 'Squat', estimated1rm: kg, achievedAt: '2026-12-01T00:00:00.000Z' }] });

beforeEach(() => mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 17, 12, 0, 0).getTime() }));
afterEach(() => mock.timers.reset());
after(async () => { await dom.act(async () => dom.root.render(null)); });

async function revisit(options?: { dropOnLeave?: boolean }) {
  let answer: unknown = lifts(160);
  let hold: ((v: unknown) => void) | null = null;
  let reads = 0;
  const connection: any = {
    origin: 'https://x.test', userId: 'u1', timezone: 'UTC',
    get: (path: string) => {
      if (path !== `/api/friends/${ID}/lifts`) return Promise.reject(new Error('no answer ' + path));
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
  const el = (show: boolean) => dom.h(WorkoutResourcesProvider as any, { resources: res }, show ? dom.h(CrewLiftsProbe as any, options ? { userId: ID, options } : { userId: ID }) : null);
  await dom.act(async () => dom.root.render(el(true))); await settle();
  assert.equal(text(), 'Squat 160', 'the first visit paints the friend’s lifts');
  await dom.act(async () => dom.root.render(el(false))); await settle();
  answer = lifts(175);
  await dom.act(async () => dom.root.render(el(true))); await settle();
  const whilePending = text();
  const readsNow = reads;
  if (hold) await dom.act(async () => { hold!(answer); });
  await settle();
  return { whilePending, after: text(), writes, reads: readsNow };
}

test('leaving Crew totals and coming back paints no old friend figure while the new read is pending, and nothing is saved', async () => {
  const seen = await revisit();
  assert.equal(seen.reads, 2, 'the friend’s lifts are read again');
  assert.equal(seen.whilePending, 'empty', 'the last visit’s friend figure does not paint first');
  assert.equal(seen.after, 'Squat 175');
  assert.ok(!seen.writes.some((k) => k.includes('lifts')), 'a friend’s lifts are never written to the phone');
});

test('without the drop-on-leave option the old figure would paint first (the option is what keeps it out)', async () => {
  const seen = await revisit({ dropOnLeave: false });
  assert.equal(seen.whilePending, 'Squat 160');
});

test('the screen reads each friend with the same options constant the revisit test uses', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL(here('../../src/features/trials/screens/CrewTotalsTrialScreen.tsx')), 'utf8');
  assert.match(source, /useTrialResource\(friendLiftsSpec\(friend\.id\), gate, CREW_FRIEND_LIFTS_OPTIONS\)/);
});
