// #4481: the profile screens read the server's compact "newest value per metric", and the saved copy
// of that view is one per account, not one per day.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  METRIC_GROUPS,
  measuredLatest,
  readingGroups,
  type MetricRow,
} from '@trainingai/shared/profile/measured-overview';
import { shiftDateStr } from '@trainingai/shared/date-utils';
import { displayBodyFat } from '@trainingai/shared/health/body-fat-display';
import { bodyOverviewSpec } from '../src/features/health/data/models.ts';
import { overviewRowsByDate } from '../src/features/settings/data/overview-rows.ts';
import { profileFigure } from '../src/features/settings/data/profile.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';

const day = (n: number, today = '2026-12-10') => shiftDateStr(today, -n);
// Main's merge, kept here as the oracle: the year of rows by date, the phone's newest rows over them.
const mainGroups = (year: MetricRow[], local: MetricRow[]) => {
  const rows = new Map(year.map((x) => [x.date, x]));
  for (const row of local) rows.set(row.date, row);
  return readingGroups(
    [...rows.values()].map((x) => ({ ...x, bodyFatPct: displayBodyFat(x as never) })) as MetricRow[],
    METRIC_GROUPS,
    profileFigure,
  );
};
const newGroups = (year: MetricRow[], local: MetricRow[]) => {
  const rows = overviewRowsByDate(measuredLatest(year, day(7)), local);
  return readingGroups(
    [...rows.values()].map((x) => ({ ...x, bodyFatPct: displayBodyFat(x as never) })) as MetricRow[],
    METRIC_GROUPS,
    profileFigure,
  );
};
const yearOfRows = (): MetricRow[] =>
  Array.from({ length: 367 }, (_, n) => ({
    date: day(n),
    steps: 4000 + n,
    weightKg: n % 4 === 0 ? null : 80 + (n % 5) / 10,
    bodyFat: n % 4 === 0 ? null : 20 + (n % 3) / 10,
    bodyFatCorrected: n % 8 === 1 ? 21.7 : null,
    hrvMs: n > 30 ? 52 : null,
    waistCm: null,
  }));

test('the compact answer renders the groups the year of rows did', () => {
  assert.deepEqual(newGroups(yearOfRows(), []), mainGroups(yearOfRows(), []));
});

test('with this phone\'s own newest rows laid over it, including one that clears a figure', () => {
  const local: MetricRow[] = [
    { date: day(0), steps: 9100, weightKg: 79.5, bodyFat: null },
    // A local row with no weight hides the server's value for that day, as it did on main.
    { date: day(3), steps: 8000, weightKg: null, bodyFat: null, hrvMs: 61 },
  ];
  assert.deepEqual(newGroups(yearOfRows(), local), mainGroups(yearOfRows(), local));
});

test('a change waiting to upload for a day older than the week does not hide that day\'s other figures', () => {
  // The server's year: steps last recorded on day(9); a weigh-in yesterday.
  const year: MetricRow[] = [
    { date: day(20), weightKg: 79, steps: 8000 },
    { date: day(9), weightKg: 81, steps: 9000 },
    { date: day(1), weightKg: 80 },
  ];
  // This phone still holds a water entry for day(9), queued since before the week began.
  const local: MetricRow[] = [{ date: day(9), waterMl: 250, steps: null, weightKg: null }];
  const figure = (groups: ReturnType<typeof newGroups>, label: string) =>
    groups.flatMap((g) => g.readings).find((r) => r.label === label);
  const groups = newGroups(year, local);
  assert.equal(figure(groups, 'Steps')?.asOf, day(9), 'steps still show, from the day they were last recorded');
  assert.equal(figure(groups, 'Weight')?.asOf, day(1));
  // A local row older than the week with its own value for a metric still wins for that day.
  const edited = newGroups(year, [{ date: day(9), steps: 12000 }]);
  assert.equal(figure(edited, 'Steps')?.asOf, day(9));
  assert.match(figure(edited, 'Steps')?.value ?? '', /12,?000/);
  assert.equal(figure(edited, 'Weight')?.asOf, day(1));
});

test('a server that could not read the history falls back as it did', () => {
  const recent = [{ date: day(1), weightKg: 80 }];
  const rows = overviewRowsByDate(null, [], recent);
  assert.deepEqual([...rows.keys()], [day(1)]);
  assert.equal(overviewRowsByDate(null, []).size, 0);
  // An answer with no compact overview at all (a server from before it) falls back the same way.
  assert.deepEqual([...overviewRowsByDate(undefined, [], recent).keys()], [day(1)]);
});

test('an older saved copy (a year of rows) is not this view and cannot reach the screen', () => {
  const spec = bodyOverviewSpec('2026-12-10');
  assert.deepEqual(spec.query, { overview: 'latest' });
  // Were a year-of-rows answer ever parsed as this view, it holds no compact field, and the screens
  // read nothing from it instead of a wrong figure.
  const legacy = spec.schema.parse({
    today: null,
    recent: [],
    latestWeightKg: null,
    latestWeightDate: null,
    activeEnergyKcalToday: null,
    measuredOverview: yearOfRows().slice(0, 3),
  });
  assert.equal(legacy.measuredLatest, undefined);
  assert.equal(overviewRowsByDate(legacy.measuredLatest, []).size, 0);
  assert.throws(() =>
    spec.schema.parse({ ...legacy, measuredLatest: { older: { weightKg: 'heavy' } } }),
  );
});

function setup() {
  const values = new Map<string, string>();
  const storage = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    remove: async (key: string) => void values.delete(key),
    keys: async (prefix: string) => [...values.keys()].filter((k) => k.startsWith(prefix)).sort(),
  };
  const answer = {
    today: null,
    recent: [],
    latestWeightKg: null,
    latestWeightDate: null,
    activeEnergyKcalToday: null,
    measuredLatest: { windowFrom: day(7), window: [], older: {} },
  };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => answer,
    post: async () => ({}),
  };
  return { values, storage, connection };
}

test('opened on three different days, one saved copy of the view remains', async () => {
  const { values, storage, connection } = setup();
  // Other saved views, and a copy of the year-of-rows shape this one replaced.
  const unrelated = 'workout-resource.v1:["/api/body-metadata",[],"2026-12-08"]';
  values.set(unrelated, '{}');
  // A neighbouring view of the same path that someone does read: the vial sheet's trend.
  const trend = 'workout-resource.v1:["/api/body-metadata",[["days","30"]],"2026-12-08"]';
  values.set(trend, '{}');
  values.set('workout-resource.v1:["/api/body-metadata",[["overview","1"]],"2026-12-07"]', '{}');
  values.set('workout-resource.v1:["/api/body-metadata",[["overview","latest"]],"2026-12-08"]', '{}');
  let now = Date.parse('2026-12-08T10:00:00Z');
  const resources = new WorkoutResources(storage, connection as never, () => now);
  for (const today of ['2026-12-09', '2026-12-10', '2026-12-11']) {
    now += 86_400_000;
    await resources.load(bodyOverviewSpec(today) as never);
    await resources.sweepsSettled();
  }
  const mine = [...values.keys()].filter((k) => k.includes('"overview"'));
  assert.deepEqual(mine, ['workout-resource.v1:["/api/body-metadata",[["overview","latest"]],"2026-12-11"]']);
  // #4490: no screen reads the plain body view any more, so its leftover copy goes once.
  assert.ok(!values.has(unrelated));
  assert.ok(values.has(trend), 'the overview sweep is no wider than the overview: the trend copy stays');
});

test('a saved copy that does not parse is no saved copy', async () => {
  const { values, storage, connection } = setup();
  const key = 'workout-resource.v1:["/api/body-metadata",[["overview","latest"]],"2026-12-10"]';
  values.set(
    key,
    JSON.stringify({ origin: connection.origin, userId: 'one', savedAt: 1, data: { measuredLatest: 'old' } }),
  );
  const resources = new WorkoutResources(storage, connection as never, () => 5);
  await resources.load(bodyOverviewSpec('2026-12-10') as never);
  const state = resources.state(bodyOverviewSpec('2026-12-10') as never) as { data: { measuredLatest: unknown } };
  assert.deepEqual(state.data.measuredLatest, { windowFrom: day(7), window: [], older: {} });
});
