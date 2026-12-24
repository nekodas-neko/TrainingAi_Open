// #4522: the data layer says when the calorie figure shown is being read again because a read
// failed, both while the good copy is held and once the lesser answer has taken its place.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { HELD_COPY_MS, WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { energySpec } from '../src/features/health/data/models.ts';
import { sqliteFixture } from './storage-fixture.ts';

const whole = { date: '2026-01-15', eaten: 500, balance: null };
const lesser = { date: '2026-01-15', eaten: 0, balance: null, degraded: ['food'] };

async function rig(t: { after(fn: () => void): void }, answers: object[]) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  const clock = { now: 0 };
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => (answers.length > 1 ? answers.shift()! : answers[0]),
    post: async () => ({}),
  };
  const make = () => new WorkoutResources(storage, connection, () => clock.now);
  return { clock, make, resources: make() };
}
const spec = energySpec('2026-01-15');

test('a held figure is marked, stays marked past the hold, and clears on a whole answer', async (t) => {
  const answers: object[] = [whole, lesser];
  const { clock, resources } = await rig(t, answers);
  const read = () => resources.state(spec);
  await resources.load(spec);
  assert.equal(read().rereading ?? null, null);

  clock.now += 6 * 60_000;
  await resources.load(spec);
  assert.equal((read().data as { eaten?: number }).eaten, 500, 'held');
  const episode = read().rereading;
  assert.equal(typeof episode, 'number');

  // The half-hour ends and the lesser figures are on screen: still the same mark.
  clock.now += HELD_COPY_MS;
  await resources.retryFailed();
  assert.equal((read().data as { eaten?: number }).eaten, 0);
  assert.equal(read().rereading, episode);

  answers.splice(0, answers.length, whole);
  clock.now += 3_600_000;
  await resources.retryFailed();
  assert.equal((read().data as { eaten?: number }).eaten, 500);
  assert.equal(read().rereading, null);
});

test('a first answer that is missing a part is marked, and so is its saved copy on reopening', async (t) => {
  const { resources, make } = await rig(t, [lesser]);
  await resources.load(spec);
  assert.equal(typeof resources.state(spec).rereading, 'number');
  const reopened = make();
  await reopened.load(spec, false, true);
  assert.equal(typeof reopened.state(spec).rereading, 'number');
});

test('an ordinary refresh is never marked', async (t) => {
  const { clock, resources } = await rig(t, [whole]);
  const seen: unknown[] = [];
  resources.subscribe(() => seen.push(resources.state(spec).rereading ?? null));
  await resources.load(spec);
  clock.now += 6 * 60_000;
  await resources.load(spec);
  await resources.load(spec, true);
  assert.ok(seen.length > 0 && seen.every((mark) => mark === null));
});

test('a whole answer downloaded in the background clears the mark', async (t) => {
  const { resources } = await rig(t, [lesser, whole]);
  await resources.load(spec);
  assert.equal(await resources.download(spec), true);
  assert.equal(resources.state(spec).rereading, null);
});

test('a read that fails ends the mark: the error says it instead, held or reopened', async (t) => {
  let offline = false;
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const storage = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  const clock = { now: 0 };
  let answer: object = whole;
  const connection = {
    origin: 'https://example.com', userId: 'one', timezone: null,
    get: async () => {
      if (offline) throw new TypeError('Network request failed');
      return answer;
    },
    post: async () => ({}),
  };
  const resources = new WorkoutResources(storage, connection, () => clock.now);
  await resources.load(spec);
  answer = lesser;
  clock.now += 6 * 60_000;
  await resources.load(spec);
  assert.equal(typeof resources.state(spec).rereading, 'number');
  offline = true;
  clock.now += 3 * 3_600_000;
  await resources.retryFailed();
  assert.ok(resources.state(spec).error);
  assert.equal(resources.state(spec).rereading, null);

  // Reopened offline on a saved copy that carries the mark.
  const fresh = energySpec('2026-01-16');
  offline = false;
  answer = { ...lesser, date: '2026-01-16' };
  await resources.load(fresh);
  offline = true;
  const reopened = new WorkoutResources(storage, connection, () => clock.now);
  await reopened.load(fresh);
  assert.ok(reopened.state(fresh).error);
  assert.equal(reopened.state(fresh).rereading, null);
});
