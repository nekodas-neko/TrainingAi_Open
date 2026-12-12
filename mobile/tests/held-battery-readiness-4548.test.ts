// #4548 part C. `/api/body-battery` and `/api/readiness-score` name the reads they lost (`degraded`). The
// phone keeps the last good copy of each for up to half an hour, and the widget is fed from that same
// held state. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { batterySpec, readinessSpec } from '../src/features/health/data/models.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { homeScoreChips } from '../src/features/home/data/score-chips.ts';
import { homeRecommendationModel } from '../src/features/home/data/recommendation-model.ts';
import { budgetEnergyModel, nutritionEnergyModel } from '../src/features/nutrition/data/energy-model.ts';
import { snapshotIdentity, widgetSnapshot } from '../src/features/widgets/snapshot.ts';
import { heldViewLifecycle, noon } from './held-spec-lifecycle.ts';
import { sqliteFixture } from './storage-fixture.ts';

const today = '2026-12-10';
const battery = (current: number, degraded?: string[]) => ({
  current,
  label: 'Good',
  trend: 'steady',
  anchor: current,
  anchorSource: 'readiness',
  anchorProvisional: false,
  charged: 10,
  drained: 5,
  hasData: true,
  series: [{ t: 1, v: current }],
  ...(degraded ? { degraded } : {}),
});
const readiness = (score: number, degraded?: string[]) => ({
  readinessDisplayScore: score,
  sleepScore: 80,
  activityScore: 60,
  restingHrLastNight: 55,
  ...(degraded ? { degraded } : {}),
});

heldViewLifecycle({
  name: 'body-battery',
  spec: () => batterySpec(today),
  healthy: (n) => battery(n),
  marked: (n, names) => battery(n, names),
  markOf: (d) => (d as { current: number } | null)?.current,
  names: ['workouts'],
});
heldViewLifecycle({
  name: 'readiness-score',
  spec: () => readinessSpec(today),
  healthy: (n) => readiness(n),
  marked: (n, names) => readiness(n, names),
  markOf: (d) => (d as { readinessDisplayScore: number } | null)?.readinessDisplayScore,
  names: ['recovery contributors'],
});

// What the widget is fed is the passive state of these two views; the identity is what it writes.
async function widgetFeed(t: { after: (f: () => void) => void }, replies: () => { b: unknown; r: unknown }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let clock = noon;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async (path: string) => (path === '/api/body-battery' ? replies().b : replies().r),
    post: async () => ({}),
  };
  const resources = new WorkoutResources(scope, connection, () => clock);
  const identity = () => {
    const b = resources.state(batterySpec(today)).data;
    const r = resources.state(readinessSpec(today)).data;
    return snapshotIdentity(
      widgetSnapshot({
        user: 'user-one',
        date: today,
        now: new Date(noon),
        timezone: 'Australia/Brisbane',
        scores: r ? homeScoreChips(r, [], today) : null,
        battery: b,
        recommendation: homeRecommendationModel({ catalog: null, catalogLoading: true, trained: [], active: undefined, restChoice: undefined, mood: undefined, moodFailed: false, today }),
        energy: nutritionEnergyModel({ totals: { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 }, recordedIntake: null, budgetKcal: 2000, targets: {}, scaledTargets: null }),
        budget: budgetEnergyModel({ totals: { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 }, recordedIntake: null, budgetKcal: 2000 }),
        water: { ml: 0, goalMl: 2500 },
      }),
    );
  };
  const load = async (force = false) => {
    await resources.load(batterySpec(today), force);
    await resources.load(readinessSpec(today), force);
  };
  return { identity, load, advance: (ms: number) => (clock += ms) };
}

test('#4548 widget: a marked battery and readiness answer do not change what it was last fed', async (t) => {
  let next = { b: battery(70), r: readiness(80) } as { b: unknown; r: unknown };
  const f = await widgetFeed(t, () => next);
  await f.load();
  const good = f.identity();
  next = { b: battery(40, ['workouts']), r: readiness(50, ['recovery contributors']) };
  f.advance(6 * 60_000);
  await f.load(true);
  assert.equal(f.identity(), good, 'the held good figures are still the ones fed');
});

test('#4548 widget: with none held a marked answer is fed as it is today', async (t) => {
  const f = await widgetFeed(t, () => ({ b: battery(40, ['workouts']), r: readiness(50, ['recovery contributors']) }));
  await f.load();
  const marked = f.identity();
  const plain = await widgetFeed(t, () => ({ b: battery(40), r: readiness(50) }));
  await plain.load();
  assert.equal(marked, plain.identity(), 'the same figures, since the mark is not drawn');
});

test('#4548 readiness: "no row yet" (no scores, no list) is not a marked answer', () => {
  const spec = readinessSpec(today);
  assert.equal(spec.degraded(spec.schema.parse({}) as never), false);
  assert.equal(spec.degraded(spec.schema.parse({ degraded: [] }) as never), false);
});
