// #5166: a whole answer downloaded in the background starts the half-hour hold, so a marked answer
// straight after it does not replace it. A download only ever makes the held copy newer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { HELD_COPY_MS, WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { energySpec } from '../src/features/health/data/models.ts';
import { sqliteFixture } from './storage-fixture.ts';

const spec = energySpec('2026-01-15');
const whole = (eaten: number) => ({ date: '2026-01-15', eaten, balance: null });
const lesser = { date: '2026-01-15', eaten: 0, balance: null, degraded: ['food'] };
const eaten = (data: unknown) => (data as { eaten?: number } | null)?.eaten;

async function rig(t: { after(fn: () => void): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  const clock = { now: 0 };
  const server = { answer: whole(500) as object };
  const resources = new WorkoutResources(
    storage,
    { origin: 'https://example.com', userId: 'one', timezone: null, get: async () => server.answer, post: async () => ({}) },
    () => clock.now,
  );
  return { resources, clock, server };
}

test('the hold is measured from the download, and reports its time', async (t) => {
  const { resources, clock, server } = await rig(t);
  await resources.load(spec);
  clock.now = 40 * 60_000;
  server.answer = whole(700);
  assert.equal(await resources.download(spec), true);
  assert.equal(resources.state(spec).goodAt, clock.now);
  assert.equal(eaten(resources.heldGoodCopy(spec)), 700);

  server.answer = lesser;
  clock.now += 6 * 60_000;
  await resources.load(spec);
  assert.equal(eaten(resources.state(spec).data), 700, 'held');
  assert.equal(eaten(resources.heldGoodCopy(spec)), 700);

  // And it is let go half an hour after the download, no later.
  clock.now = 40 * 60_000 + HELD_COPY_MS + 1;
  assert.equal(resources.heldGoodCopy(spec), null);
  await resources.retryFailed();
  assert.equal(eaten(resources.state(spec).data), 0);
});

test('a marked download never moves the hold on', async (t) => {
  const { resources, clock, server } = await rig(t);
  await resources.load(spec);
  server.answer = lesser;
  clock.now = 20 * 60_000;
  assert.equal(await resources.download(spec), false);
  assert.equal(resources.state(spec).goodAt, 0);
  clock.now = HELD_COPY_MS + 1;
  assert.equal(resources.heldGoodCopy(spec), null);
  // Past the hold the marked answer is what is shown, and nothing is held from it.
  assert.equal(await resources.download(spec), true);
  assert.equal(resources.state(spec).goodAt, null);
  assert.equal(resources.heldGoodCopy(spec), null);
});

test('a view the person’s own write ends the hold of is held again from a download after it', async (t) => {
  const { resources, server } = await rig(t);
  const listing = { ...spec, writeEndsHold: true };
  await resources.load(listing);
  await resources.invalidate([listing.path]);
  assert.equal(resources.heldGoodCopy(listing), null);
  server.answer = whole(700);
  assert.equal(await resources.download(listing), true);
  assert.equal(eaten(resources.heldGoodCopy(listing)), 700);
});
