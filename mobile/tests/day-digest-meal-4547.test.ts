// #4547 fix round 2. The end-of-day summary kept for the day cannot include a meal logged after it was
// kept, so the sheet reopened later must show the new summary even when the answer is marked. Runs the real
// nutrition relay and the real resource layer. Made-up text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { readDayDigest } from '../src/features/nutrition/data/models.ts';
import { nutritionChangeRelay } from '../src/features/nutrition/data/nutrition-changes.ts';
import { expireInBackground, healthReadPaths } from '../src/core/sync/health-invalidation.ts';
import { sqliteFixture } from './storage-fixture.ts';

const date = '2026-12-10';
const noon = Date.parse('2026-12-10T02:00:00Z');
const MIN = 60_000;

async function sheet(t: { after(fn: () => void): void }) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let clock = noon;
  let reply: unknown = { digest: 'Made-up summary without the meal', date };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => ({}),
    post: async () => reply,
  };
  const resources = new WorkoutResources(scope, connection as never, () => clock);
  return {
    resources,
    say: (next: unknown) => (reply = next),
    advance: (ms: number) => (clock += ms),
    open: () => readDayDigest(resources as never, date, () => clock, () => {}),
  };
}
const marked = { digest: 'Made-up summary with the meal', date, degraded: ['treadmill steps'] };

test('a meal logged after the summary was kept: reopened at +10 minutes with a marked answer, the new summary shows', async (t) => {
  const s = await sheet(t);
  assert.equal((await s.open())?.digest, 'Made-up summary without the meal');
  s.advance(MIN);
  nutritionChangeRelay(s.resources, 0, { set: () => 1, clear: () => {} }).notify();
  s.say(marked);
  s.advance(9 * MIN);
  assert.equal((await s.open())?.digest, 'Made-up summary with the meal');
});

test('with no write since, a marked answer still shows the good kept summary', async (t) => {
  const s = await sheet(t);
  await s.open();
  s.say(marked);
  s.advance(10 * MIN);
  assert.equal((await s.open())?.digest, 'Made-up summary without the meal');
});

test('a background invalidation (a health import) does not drop the kept summary', async (t) => {
  const s = await sheet(t);
  await s.open();
  s.advance(3 * MIN);
  expireInBackground(s.resources, healthReadPaths);
  s.say(marked);
  s.advance(7 * MIN);
  assert.equal((await s.open())?.digest, 'Made-up summary without the meal');
});
