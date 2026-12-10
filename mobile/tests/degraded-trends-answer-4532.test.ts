// #4532. /api/health-trends names the reads an energy-balance answer lost (`degraded`). The phone's saved
// view keeps a good copy for up to half an hour (HELD_COPY_MS), reads again through the backoff, and never
// trusts a saved copy that carries the mark, as it does for the body and energy views. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { HELD_COPY_MS, WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { correlationSpec } from '../src/features/health/data/models.ts';
import { sqliteFixture } from './storage-fixture.ts';

const noon = Date.parse('2026-12-10T02:00:00Z'); // noon in Brisbane
const answer = (count: number, degraded?: string[]) => ({
  view: 'energy-balance',
  insight: `Made-up insight ${count}`,
  hasSufficientData: true,
  buckets: [{ label: '0–400', avg: 2, count }],
  ...(degraded ? { degraded } : {}),
});
const countOf = (data: unknown) => (data as { buckets: { count: number }[] } | null)?.buckets[0].count;

async function resourcesFor(t: { after: (f: () => void) => void }, replies: () => unknown) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let reads = 0;
  let clock = noon;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => {
      reads++;
      return replies();
    },
    post: async () => ({}),
  };
  return {
    reads: () => reads,
    advance: (ms: number) => (clock += ms),
    open: () => new WorkoutResources(scope, connection, () => clock),
  };
}

const spec = () => correlationSpec('energy-balance') as never;
/** Longer than the view stays fresh, shorter than a good copy is held: a load here makes a real read. */
const PAST_FRESH = 16 * 60_000;

test('the view keeps the mark the server put on an answer', () => {
  const parsed = correlationSpec('energy-balance').schema.parse(answer(4, ['check-ins']));
  assert.deepEqual(parsed.degraded, ['check-ins']);
  assert.equal(correlationSpec('energy-balance').degraded(parsed), true);
  assert.equal(correlationSpec('energy-balance').degraded(correlationSpec('energy-balance').schema.parse(answer(4))), false);
});

test('a marked answer that is read never replaces the good copy held, on screen or saved', async (t) => {
  let next: unknown = answer(12);
  const f = await resourcesFor(t, () => next);
  const resources = f.open();
  await resources.load(spec());
  assert.equal(countOf(resources.state(spec()).data), 12);
  // Past the view's own freshness (15 minutes), so this load really reads, and inside the hold.
  f.advance(PAST_FRESH);
  next = answer(3, ['logging completeness']);
  await resources.load(spec());
  assert.equal(f.reads(), 2, 'the marked answer was read');
  assert.equal(countOf(resources.state(spec()).data), 12);
  assert.equal(resources.state(spec()).error, null);
  const restarted = f.open();
  await restarted.load(spec(), false, true);
  assert.equal(countOf(restarted.state(spec()).data), 12);
});

test('after half an hour the newer marked answer shows, and a good one starts a new hold', async (t) => {
  let next: unknown = answer(12);
  const f = await resourcesFor(t, () => next);
  const resources = f.open();
  await resources.load(spec());
  f.advance(HELD_COPY_MS + 60_000);
  next = answer(3, ['meal estimates']);
  await resources.load(spec());
  assert.equal(f.reads(), 2);
  assert.equal(countOf(resources.state(spec()).data), 3);
  f.advance(31_000);
  next = answer(14);
  await resources.load(spec());
  assert.equal(f.reads(), 3, 'a marked answer is read again soon');
  assert.equal(countOf(resources.state(spec()).data), 14);
  f.advance(PAST_FRESH);
  next = answer(1, ['check-ins']);
  await resources.load(spec());
  assert.equal(f.reads(), 4, 'the marked answer was read');
  assert.equal(countOf(resources.state(spec()).data), 14);
});

test('a saved marked copy is read again on reopening, a good one is trusted', async (t) => {
  let next: unknown = answer(3, ['check-ins']);
  const f = await resourcesFor(t, () => next);
  await f.open().load(spec());
  assert.equal(f.reads(), 1);
  f.advance(60_000);
  await f.open().load(spec());
  assert.equal(f.reads(), 2, 'the marked copy is read again');
  next = answer(12);
  f.advance(60_000);
  await f.open().load(spec());
  assert.equal(f.reads(), 3);
  f.advance(60_000);
  await f.open().load(spec());
  assert.equal(f.reads(), 3, 'a good saved copy is trusted');
});

test('other views never carry the mark, so nothing about them changes', async () => {
  const parsed = correlationSpec('bedtime-sleep').schema.parse({ insight: 'x', hasSufficientData: false, buckets: [] });
  assert.equal(correlationSpec('bedtime-sleep').degraded(parsed), false);
});
