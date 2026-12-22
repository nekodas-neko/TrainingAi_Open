// #4547 fix round 2. Lines of the hold that earlier tests did not pin: a saved marked copy is never given a
// good-answer time, and `download` ignores a saved copy that is marked, from a clock that was set back, or
// from another local day. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { HELD_COPY_MS, WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { nextPrescriptionSpec } from '../src/features/workouts/data/models.ts';
import { correlationSpec } from '../src/features/health/data/models.ts';
import { sqliteFixture } from './storage-fixture.ts';

const MIN = 60_000;
const noon = Date.parse('2026-12-10T02:00:00Z'); // noon in Brisbane
const trends = (count: number, degraded?: string[]) => ({
  view: 'energy-balance',
  insight: 'Made-up insight',
  hasSufficientData: true,
  buckets: [{ label: '0–400', avg: 2, count }],
  ...(degraded ? { degraded } : {}),
});
const countOf = (data: unknown) => (data as { buckets: { count: number }[] } | null)?.buckets[0].count;
const trendsSpec = () => correlationSpec('energy-balance') as never;
const suggestion = (kg: number, degraded?: string[]) => ({
  isRestDay: false,
  sessionName: 'Made-up session',
  ...(degraded ? { degraded } : {}),
  exercises: [{ name: 'Made-up lift', exerciseType: 'weighted', sets: [{ weightKg: kg, reps: 8, restSec: 90 }] }],
});

async function fixture(t: { after: (f: () => void) => void }, reply: () => unknown, timezone: string | null = null) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let clock = noon;
  const connection = { origin: 'https://example.com', userId: 'one', timezone, get: async () => reply(), post: async () => ({}) };
  return {
    advance: (ms: number) => (clock += ms),
    set: (to: number) => (clock = to),
    open: () => new WorkoutResources(scope, connection as never, () => clock),
  };
}

test('a saved marked copy is shown on opening but is not given a good-answer time', async (t) => {
  let next: unknown = trends(3, ['meal estimates']);
  const f = await fixture(t, () => next);
  await f.open().load(trendsSpec());
  const reopened = f.open();
  await reopened.load(trendsSpec(), false, true);
  assert.equal(countOf(reopened.state(trendsSpec()).data), 3);
  assert.equal(reopened.state(trendsSpec()).goodAt, null, 'what is shown is not a good copy');
  // A saved good copy is: its time is when it was saved.
  next = trends(12);
  const good = f.open();
  f.advance(MIN);
  await good.load(trendsSpec(), true);
  const again = f.open();
  await again.load(trendsSpec(), false, true);
  assert.equal(again.state(trendsSpec()).goodAt, noon + MIN);
});

test('download takes a marked answer when the saved copy is itself marked', async (t) => {
  let next: unknown = trends(3, ['meal estimates']);
  const f = await fixture(t, () => next);
  const r = f.open();
  assert.equal(await r.download(trendsSpec()), true, 'nothing saved: taken');
  next = trends(2, ['meal estimates']);
  f.advance(5 * MIN);
  assert.equal(await r.download(trendsSpec()), true, 'a marked saved copy is not a good one to keep');
  await f.open().load(trendsSpec(), false, true);
  const reopened = f.open();
  await reopened.load(trendsSpec(), false, true);
  assert.equal(countOf(reopened.state(trendsSpec()).data), 2);
});

test('download does not hold a saved copy from a clock that was set back', async (t) => {
  let next: unknown = trends(12);
  const f = await fixture(t, () => next);
  const r = f.open();
  await r.download(trendsSpec());
  next = trends(3, ['meal estimates']);
  f.set(noon - 5 * MIN); // the clock moved back: the saved copy is from the future
  assert.equal(await r.download(trendsSpec()), true);
});

test('download does not hold a saved copy past half an hour, and holds one just inside it', async (t) => {
  let next: unknown = trends(12);
  const f = await fixture(t, () => next);
  const r = f.open();
  await r.download(trendsSpec());
  next = trends(3, ['meal estimates']);
  f.advance(HELD_COPY_MS);
  assert.equal(await r.download(trendsSpec()), false, 'exactly half an hour old is still held');
  f.advance(1);
  assert.equal(await r.download(trendsSpec()), true);
});

test('download does not hold a saved copy from another local day for a view whose key has no date', async (t) => {
  let next: unknown = suggestion(60);
  const f = await fixture(t, () => next, 'Australia/Brisbane');
  const r = f.open();
  f.set(Date.parse('2026-12-10T13:50:00Z')); // 23:50 in Brisbane
  assert.equal(await r.download(nextPrescriptionSpec as never), true);
  next = suggestion(40, ['starting estimates']);
  f.advance(20 * MIN); // 00:10 the next day
  assert.equal(await r.download(nextPrescriptionSpec as never), true, 'the copy is from yesterday: not held');
  // Same day, same twenty minutes: held.
  next = suggestion(60);
  f.set(Date.parse('2026-12-10T02:00:00Z'));
  await r.download(nextPrescriptionSpec as never);
  next = suggestion(40, ['starting estimates']);
  f.advance(20 * MIN);
  assert.equal(await r.download(nextPrescriptionSpec as never), false);
});
