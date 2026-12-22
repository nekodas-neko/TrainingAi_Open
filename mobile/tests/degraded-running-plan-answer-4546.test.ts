// #4546. /api/running-plan marks an answer built while a snapshot read failed (`degraded`) and stores no
// row for the day from it. The phone's saved view must not keep that run as today's good copy: it never
// replaces a good copy held, and a saved marked copy is read again when opened. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { runningPlanSpec } from '../src/features/activities/data/models.ts';
import { sqliteFixture } from './storage-fixture.ts';

const noon = Date.parse('2026-12-10T02:00:00Z'); // noon in Brisbane
const TODAY = '2026-12-10';
const answer = (hrHighBpm: number, degraded?: boolean) => ({
  plan: { id: 'plan-1', frameworkKey: 'polarized-80-20' },
  prescription: {
    type: 'easy', durationMin: 30, distanceKm: null, rationale: 'Made-up easy run',
    targets: { zoneIds: [1, 2], hrLowBpm: 60, hrHighBpm },
  },
  gateAction: 'proceed',
  gateReasons: [],
  run: degraded ? null : { status: 'pending', durationMin: 30 },
  ...(degraded ? { degraded: true } : {}),
});
const highOf = (data: unknown) => (data as { prescription: { targets: { hrHighBpm: number } } } | null)?.prescription.targets.hrHighBpm;
const spec = () => runningPlanSpec(TODAY) as never;

async function resourcesFor(t: { after: (f: () => void) => void }, replies: () => unknown) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let reads = 0;
  let clock = noon;
  const connection = {
    origin: 'https://example.com', userId: 'one', timezone: null,
    get: async () => { reads++; return replies(); },
    post: async () => ({}),
  };
  return { reads: () => reads, advance: (ms: number) => (clock += ms), open: () => new WorkoutResources(scope, connection, () => clock) };
}

test('the view keeps the mark the server put on an answer, and only that one', () => {
  const view = runningPlanSpec(TODAY);
  assert.equal(view.degraded(view.schema.parse(answer(147, true))), true);
  assert.equal(view.degraded(view.schema.parse(answer(162))), false);
});

test('a marked answer never replaces the good copy held for today', async (t) => {
  let next: unknown = answer(162);
  const f = await resourcesFor(t, () => next);
  const resources = f.open();
  await resources.load(spec());
  assert.equal(highOf(resources.state(spec()).data), 162);
  f.advance(6 * 60_000); // past the view's own freshness, inside the hold
  next = answer(147, true);
  await resources.load(spec());
  assert.equal(f.reads(), 2, 'the marked answer was read');
  assert.equal(highOf(resources.state(spec()).data), 162);
  const restarted = f.open();
  await restarted.load(spec(), false, true);
  assert.equal(highOf(restarted.state(spec()).data), 162);
});

test('a saved marked copy is read again on reopening, a good one is trusted', async (t) => {
  let next: unknown = answer(147, true);
  const f = await resourcesFor(t, () => next);
  await f.open().load(spec());
  f.advance(60_000);
  await f.open().load(spec());
  assert.equal(f.reads(), 2, 'the marked copy is read again');
  next = answer(162);
  f.advance(60_000);
  await f.open().load(spec());
  f.advance(60_000);
  await f.open().load(spec());
  assert.equal(f.reads(), 3, 'a good saved copy is trusted');
});
