// #4547 / #4553. The trophies and a friend's profile name the reads that were lost when judging the
// calorie-goal trophies (`degraded`). A trophy judged without them can read locked, so the phone keeps the
// good copy for up to half an hour. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { achievementsSpec } from '../src/features/rewards/data/models.ts';
import { friendProfileSpec } from '../src/features/social/data/models.ts';
import { HELD_COPY_MS, WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { heldViewLifecycle, noon } from './held-spec-lifecycle.ts';
import { sqliteFixture } from './storage-fixture.ts';

const lost = ['calorie budgets'];
const trophy = (unlocked: boolean) => ({ id: 'a1', name: 'Made-up trophy', description: 'x', icon: 'i', category: 'c', xpReward: 10, unlocked, progress: 1, goal: 1, current: 1 });
const rewards = (xp: number, degraded?: string[]) => ({
  level: 2, levelLabel: 'Two', xp, currentLevelXp: 0, nextLevelXp: 500,
  lifetimeStats: { sessions: 1, totalVolumeKg: 1, bestStreak: 1, totalSets: 1, totalDistanceKm: 0 },
  achievements: [trophy(degraded === undefined)],
  ...(degraded ? { degraded } : {}),
});
heldViewLifecycle({
  name: 'achievements',
  spec: () => achievementsSpec,
  healthy: (n) => rewards(n),
  marked: (n, names) => rewards(n, names),
  markOf: (d) => (d as { xp: number } | null)?.xp,
  names: lost,
});

const ID = '00000000-0000-4000-8000-000000000001';
const profile = (xp: number, unlocked: boolean, degraded?: string[]) => ({
  id: ID, displayName: 'Friend', name: null, avatar: null, friendCode: null, equippedTitle: null,
  level: 2, levelLabel: 'Two', xp, currentLevelXp: 0, nextLevelXp: 500, lifetimeSessions: 1, lifetimeVolumeKg: 1,
  bestStreak: 1, totalDistanceKm: 0, trophyCase: [], unlockedAchievementIds: unlocked ? ['a1'] : [],
  achievements: [trophy(unlocked)], ...(degraded ? { degraded } : {}),
});

test('#4547 friend profile: a marked profile does not replace the good one on screen, for half an hour', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let next: unknown = profile(12, true);
  let clock = noon;
  let reads = 0;
  const connection = { origin: 'https://example.com', userId: 'one', timezone: null, get: async () => (reads++, next), post: async () => ({}) };
  const resources = new WorkoutResources(scope, connection, () => clock);
  const spec = () => friendProfileSpec(ID) as never;
  await resources.load(spec());
  assert.equal((resources.state(spec()).data as { xp: number }).xp, 12);
  next = profile(3, false, lost);
  clock += 2 * 60_000;
  await resources.load(spec(), true);
  assert.equal(reads, 2);
  const shown = resources.state(spec()).data as { xp: number; unlockedAchievementIds: string[] };
  assert.equal(shown.xp, 12);
  assert.deepEqual(shown.unlockedAchievementIds, ['a1'], 'the trophy still reads unlocked');
  // Past the hold the marked profile shows, as does a healthy one once it comes.
  clock += HELD_COPY_MS;
  await resources.load(spec(), true);
  assert.equal((resources.state(spec()).data as { xp: number }).xp, 3);
  next = profile(14, true);
  clock += 31_000;
  await resources.load(spec(), true);
  assert.equal((resources.state(spec()).data as { xp: number }).xp, 14);
});

test('#4547 friend profile: an unmarked profile is shown as before', () => {
  const spec = friendProfileSpec(ID);
  assert.equal(spec.degraded(spec.schema.parse(profile(5, true)) as never), false);
  assert.equal(spec.degraded(spec.schema.parse(profile(5, true, lost)) as never), true);
});
