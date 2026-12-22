import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { buildCatalog } from '../src/features/workouts/catalog.ts';
import { buildWidgetSnapshot, type WidgetInputs } from '../src/features/widgets/build-snapshot.ts';
import { homeScoreChips } from '../src/features/home/data/score-chips.ts';
import { homeRecommendationModel } from '../src/features/home/data/recommendation-model.ts';
import { trainingDays } from '../src/features/home/data/models.ts';
import { widgetEnergyModels } from '../src/features/widgets/energy-hold.ts';
import { hasContent, snapshotIdentity, widgetSnapshot } from '../src/features/widgets/snapshot.ts';
import { workoutFixture } from './workout-fixture.ts';

// #4952 item 4: the snapshot is built when the debounce fires, from raw inputs. For the same inputs
// it must be the snapshot the render-time chain made: the old chain, spelled out step by step.
const today = '2026-10-23';
const now = new Date('2026-10-23T07:42:00+11:00');
const f = workoutFixture();
const catalog = buildCatalog(f.meta, f.next, f.all, f.reader, 123);
const nights = [
  { date: '2026-10-23', durationHours: 7.4, provisional: false },
  { date: '2026-10-22', durationHours: 6.1, provisional: false },
  { date: '2026-10-20', durationHours: 8, provisional: false },
];
const inputs = (over: Partial<WidgetInputs> = {}): WidgetInputs => ({
  userId: 'user-one',
  today,
  timezone: 'Australia/Sydney',
  readiness: { readinessDisplayScore: 78.4, sleepScore: 84, activityScore: 61, restingHrLastNight: 52 } as never,
  nights: nights as never,
  battery: null,
  catalog,
  catalogLoading: false,
  trainedDays: [undefined, undefined, undefined] as never,
  journalWorkouts: [],
  restChoice: undefined,
  mood: { soreMuscles: [], energyLevel: 'good' },
  moodFailed: false,
  energyInputs: {
    totals: { calories: 1260, proteinG: 98, carbsG: 132, fatG: 46 },
    recordedIntake: null,
    targets: { proteinG: 160, carbsG: 250, fatG: 70 },
    energy: null,
    withheld: false,
  } as never,
  waterMl: 1250,
  goalMl: 2500,
  collections: null,
  ...over,
});

// What useWidgetSnapshot did on main, from the same inputs.
function before(i: WidgetInputs) {
  const kept = i.nights.filter((r) => r.date === i.today || r.date === shiftDateStr(i.today, -1));
  const scores = i.readiness ? homeScoreChips(i.readiness, kept, i.today) : null;
  const recommendation = homeRecommendationModel({
    catalog: i.catalog,
    catalogLoading: i.catalogLoading,
    trained: trainingDays(i.trainedDays, i.journalWorkouts)[i.today] ?? [],
    active: i.journalWorkouts.find((w) => w.status === 'active'),
    restChoice: i.restChoice,
    mood: i.mood,
    moodFailed: i.moodFailed,
    today: i.today,
  });
  const { budget, energy } = widgetEnergyModels(i.energyInputs);
  const built = widgetSnapshot({
    user: i.userId, date: i.today, now, timezone: i.timezone, scores, battery: i.battery,
    recommendation, energy, budget, water: { ml: i.waterMl, goalMl: i.goalMl }, collections: i.collections,
  });
  return hasContent(built) ? { json: JSON.stringify(built), identity: snapshotIdentity(built) } : null;
}

test('the debounced build gives the snapshot the render-time chain gave, byte for byte', () => {
  for (const over of [
    {},
    { moodFailed: true, mood: undefined },
    { restChoice: true },
    { readiness: null, waterMl: null },
    { catalog: null, catalogLoading: true },
    { nights: [] },
  ] as Partial<WidgetInputs>[]) {
    const i = inputs(over);
    const after = buildWidgetSnapshot(i, now);
    assert.deepEqual(after, before(i));
    assert.ok(after === null || after.json.length > 0);
  }
  assert.ok(buildWidgetSnapshot(inputs(), now), 'the base case has content');
});

test('only the two nights the chips read matter, and the time of the write does not change the identity', () => {
  const a = buildWidgetSnapshot(inputs(), now)!;
  const b = buildWidgetSnapshot(inputs({ nights: nights.slice(0, 2) as never }), new Date(now.getTime() + 600_000))!;
  assert.equal(a.identity, b.identity);
});

test('WidgetSync reads the clock, sleep and body alone and builds only in the write', () => {
  const source = readFileSync(new URL('../src/features/widgets/WidgetSync.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /useHealthData\b/);
  for (const hook of ['useHealthClock', 'useHealthSleep', 'useHealthBody']) assert.match(source, new RegExp(hook));
  assert.doesNotMatch(source, /widgetSnapshot\(|homeScoreChips\(|homeRecommendationModel\(/, 'no snapshot maths in render');
  assert.match(source, /buildWidgetSnapshot\(inputs\)/, 'built inside write()');
});
