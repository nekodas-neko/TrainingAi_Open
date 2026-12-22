// #4547 fix round. Views whose key has no date (the next-session suggestion, one session's preview) hold
// a good copy only within the local day it was taken. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { nextPrescriptionSpec, sessionPreparationSpec } from '../src/features/workouts/data/models.ts';
import { sqliteFixture } from './storage-fixture.ts';

const noon = Date.parse('2026-12-10T02:00:00Z'); // noon in Brisbane
const MIN = 60_000;
const rest = (weightKg: number, degraded?: string[]) => ({
  isRestDay: false,
  sessionName: 'Made-up session',
  exercises: [{ name: 'Made-up lift', exerciseType: 'weighted', sets: [{ weightKg, reps: 8, restSec: 90 }] }],
  ...(degraded ? { degraded } : {}),
});
const preview = (weightKg: number, degraded?: string[]) => ({
  exercises: [{ name: 'Made-up lift', weightKg }],
  aiPrescriptionPending: false,
  ...(degraded ? { degraded } : {}),
});

async function open(t: { after: (f: () => void) => void }, reply: () => unknown, timezone: string | null = null) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let clock = noon + 11 * 60 * MIN + 50 * MIN; // 23:50 local
  const connection = { origin: 'https://example.com', userId: 'one', timezone, get: async () => reply(), post: async () => ({}) };
  return { advance: (ms: number) => (clock += ms), resources: new WorkoutResources(scope, connection, () => clock) };
}
const weightOf = (d: unknown) =>
  (d as { exercises: { weightKg?: number; sets?: { weightKg: number }[] }[] } | null)?.exercises[0].weightKg ??
  (d as { exercises: { sets: { weightKg: number }[] }[] } | null)?.exercises[0].sets[0].weightKg;

for (const [name, spec, healthy, marked] of [
  ['next-session suggestion', nextPrescriptionSpec, rest, rest],
  ['session preview', sessionPreparationSpec('session-one'), preview, preview],
] as const) {
  test(`${name}: a copy from 23:50 is held at 23:55 but not at 00:05 the next day`, async (t) => {
    let next: unknown = healthy(60);
    const f = await open(t, () => next);
    await f.resources.load(spec as never);
    next = marked(20, ['starting estimates']);
    f.advance(5 * MIN);
    await f.resources.load(spec as never);
    assert.equal(weightOf(f.resources.state(spec as never).data), 60, 'same day: held');
    f.advance(10 * MIN); // 00:05, a new local day, still inside half an hour
    await f.resources.load(spec as never);
    assert.equal(weightOf(f.resources.state(spec as never).data), 20, 'next day: the marked answer shows');
  });
}

test('the day follows the account zone, not the device', async (t) => {
  let next: unknown = rest(60);
  // 23:50 in Brisbane is 02:50 the next day in Auckland: 00:05 Brisbane is still the same Auckland day.
  const f = await open(t, () => next, 'Pacific/Auckland');
  await f.resources.load(nextPrescriptionSpec as never);
  next = rest(20, ['starting estimates']);
  f.advance(15 * MIN);
  await f.resources.load(nextPrescriptionSpec as never);
  assert.equal(weightOf(f.resources.state(nextPrescriptionSpec as never).data), 60);
});

test('an invalid zone is never held and never throws', async (t) => {
  let next: unknown = rest(60);
  const f = await open(t, () => next, 'Not/AZone');
  await f.resources.load(nextPrescriptionSpec as never);
  next = rest(20, ['starting estimates']);
  f.advance(5 * MIN);
  await f.resources.load(nextPrescriptionSpec as never);
  assert.equal(weightOf(f.resources.state(nextPrescriptionSpec as never).data), 20);
});
