// #4547 fix round 2. A logged meal must leave the good calorie budget on screen when the re-read comes
// back marked, exactly as `main` does (#4497): intake is the phone's own, so the meal still comes off it.
// Runs through the real nutrition relay and the real resource layer, and passes on `main` too. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { energySpec } from '../src/features/health/data/models.ts';
import { nutritionChangeRelay } from '../src/features/nutrition/data/nutrition-changes.ts';
import { sqliteFixture } from './storage-fixture.ts';

const noon = Date.parse('2026-12-10T02:00:00Z');
const MIN = 60_000;
const answer = (budgetKcal: number, degraded?: string[]) => ({
  date: '2026-12-10',
  balance: { budgetKcal },
  ...(degraded ? { degraded } : {}),
});
const budgetOf = (data: unknown) => (data as { balance: { budgetKcal: number } } | null)?.balance.budgetKcal;
const spec = () => energySpec('2026-12-10') as never;

for (const [name, minutes] of [['+11', 11], ['+16', 16]] as const) {
  test(`after a logged meal the good budget stays at ${name} minutes when the server answers marked, and after a restart`, async (t) => {
    const db = sqliteFixture();
    t.after(() => db.connection.close());
    const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
    let clock = noon;
    let next: unknown = answer(2500);
    const connection = {
      origin: 'https://example.com',
      userId: 'one',
      timezone: null,
      get: async () => next,
      post: async () => ({}),
    };
    const open = () => new WorkoutResources(scope, connection, () => clock);
    const resources = open();
    await resources.load(spec());
    assert.equal(budgetOf(resources.state(spec()).data), 2500);
    // The meal is logged one minute in; the server's next answer lost a read and is marked and lower.
    clock += MIN;
    const relay = nutritionChangeRelay(resources, 0, { set: () => 1, clear: () => {} });
    relay.notify();
    next = answer(1900, ['meal estimates']);
    clock += (minutes - 1) * MIN;
    await resources.load(spec());
    assert.equal(budgetOf(resources.state(spec()).data), 2500);
    const restarted = open();
    await restarted.load(spec(), false, true);
    assert.equal(budgetOf(restarted.state(spec()).data), 2500, 'the marked copy was not saved over the good one');
  });
}
