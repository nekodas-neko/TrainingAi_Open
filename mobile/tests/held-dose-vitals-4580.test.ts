// #4580 item 2. The dose-and-vitals card and the vial sheet's heart-response card name a lost read
// (`degraded`, #4548: the lookup of when the ring source switched). A marked answer must not replace a good
// copy held for under half an hour. Both list the person's own dose log, so a dose they log ends the hold.
// Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { doseVitalsSpec } from '../src/features/health/data/models.ts';
import { heartResponseSpec, nutritionPaths } from '../src/features/nutrition/data/models.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { heldViewLifecycle, noon } from './held-spec-lifecycle.ts';
import { sqliteFixture } from './storage-fixture.ts';

const dose = (n: number) => ({ supplementName: 'Vial one', date: '2026-12-09', amount: n, unit: 'mg' });
const doseVitals = (n: number, degraded?: string[]) => ({
  effectLookbackDays: 3,
  doses: [dose(n)],
  nights: [{ date: '2026-12-09', restingHr: 52, hrvMs: 60, restingHrBaseline: 53, hrvBaseline: 61 }],
  ...(degraded ? { degraded } : {}),
});
const heart = (n: number, degraded?: string[]) => ({
  doses: [{ supplementId: 'supp-one', supplementName: 'Vial one', date: '2026-12-09', amount: n, unit: 'mg', doseText: null, takenAt: null }],
  nights: [{ date: '2026-12-09', restingHr: 52, hrvMs: 60 }],
  ...(degraded ? { degraded } : {}),
});
const amount = (key: 'doses') => (d: unknown) => (d as { [k in typeof key]: { amount: number }[] } | null)?.doses[0]?.amount;

heldViewLifecycle({
  name: 'dose-vitals',
  spec: () => doseVitalsSpec,
  healthy: (n) => doseVitals(n),
  marked: (n, names) => doseVitals(n, names),
  markOf: amount('doses'),
  names: ['switch day'],
});
heldViewLifecycle({
  name: 'heart-response',
  spec: () => heartResponseSpec('supp-one'),
  healthy: (n) => heart(n),
  marked: (n, names) => heart(n, names),
  markOf: amount('doses'),
  names: ['switch day'],
});

// A dose logged on the phone reaches these cards only through the answer read after the write: the write
// invalidates `nutritionPaths`. The new dose must show at once, even when that answer is marked.
for (const [name, spec, healthy, marked] of [
  ['dose-vitals', () => doseVitalsSpec, doseVitals, doseVitals],
  ['heart-response', () => heartResponseSpec('supp-one'), heart, heart],
] as const) {
  test(`#4580 ${name}: a dose logged on the phone shows at once, though the answer that has it is marked`, async (t) => {
    const db = sqliteFixture();
    t.after(() => db.connection.close());
    const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
    let next: unknown = healthy(10);
    let clock = noon;
    const resources = new WorkoutResources(scope, { origin: 'https://example.com', userId: 'one', timezone: null, get: async () => next, post: async () => ({}) }, () => clock);
    await resources.load(spec() as never);
    assert.equal(amount('doses')(resources.state(spec() as never).data), 10);
    resources.invalidate(nutritionPaths);
    next = marked(25, ['switch day']);
    clock += 60_000;
    await resources.load(spec() as never);
    assert.equal(amount('doses')(resources.state(spec() as never).data), 25, 'the dose just logged is on the card');
  });
}
