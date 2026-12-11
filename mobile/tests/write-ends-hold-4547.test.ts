// #4547 fix round. A write the person makes expires the views it touches; the held good copy must not
// outlive that, or a marked re-read hides what they just did (a finished workout, a walk) for up to
// half an hour. Without a write the hold is unchanged. Made-up numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { HELD_COPY_MS, WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { daySpec } from '../src/features/workouts/data/models.ts';
import { correlationSpec, energySpec } from '../src/features/health/data/models.ts';
import { sqliteFixture } from './storage-fixture.ts';

const noon = Date.parse('2026-12-10T02:00:00Z');
const exercise = (id: string) => ({
  name: `Made-up lift ${id}`,
  sessionName: 'Made-up session',
  exerciseType: null,
  weightKg: 40,
  setWeights: [40],
  sets: 1,
  reps: [5],
  timeToCompleteSet: null,
  loggedAt: null,
  exerciseLogId: `log-${id}`,
  workoutSessionId: 'ws-1',
});
const dayAnswer = (ids: string[], degraded?: string[]) => ({
  date: '2026-12-10',
  exercises: ids.map(exercise),
  ...(degraded ? { degraded } : {}),
});
const idsOf = (data: unknown) => (data as { exercises: { exerciseLogId: string }[] } | null)?.exercises.map((e) => e.exerciseLogId.replace('log-', ''));

async function fixture(t: { after: (f: () => void) => void }, reply: () => unknown) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let clock = noon;
  let reads = 0;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => {
      reads++;
      return reply();
    },
    post: async () => ({}),
    put: async () => ({}),
    patch: async () => ({}),
    delete: async () => ({}),
  };
  return {
    reads: () => reads,
    advance: (ms: number) => (clock += ms),
    resources: new WorkoutResources(scope, connection, () => clock),
  };
}
const spec = () => daySpec('2026-12-10') as never;
const MIN = 60_000;

for (const later of [5, 20, 40]) {
  test(`a finished workout stays in the day log ${later} minutes on, even when the re-read is marked`, async (t) => {
    let next: unknown = dayAnswer([]);
    const f = await fixture(t, () => next);
    await f.resources.load(spec());
    await f.resources.write('POST', '/api/workout-finish', {}, ['/api/day-log']);
    next = dayAnswer(['a'], ['calorie budget']);
    f.advance(later * MIN);
    await f.resources.load(spec());
    assert.deepEqual(idsOf(f.resources.state(spec()).data), ['a']);
  });
}

test('a second logged exercise shows at once, and the hold works again once a good answer lands', async (t) => {
  let next: unknown = dayAnswer(['a']);
  const f = await fixture(t, () => next);
  await f.resources.load(spec());
  await f.resources.write('POST', '/api/log-exercise', {}, ['/api/day-log']);
  next = dayAnswer(['a', 'b'], ['calorie budget']);
  await f.resources.load(spec());
  assert.deepEqual(idsOf(f.resources.state(spec()).data), ['a', 'b']);
  // A good answer after the write is a new good copy: a marked one with no write after it is held.
  next = dayAnswer(['a', 'b', 'c']);
  f.advance(31_000);
  await f.resources.load(spec());
  next = dayAnswer([], ['calorie budget']);
  f.advance(31_000);
  await f.resources.load(spec());
  assert.deepEqual(idsOf(f.resources.state(spec()).data), ['a', 'b', 'c']);
});

test('without a write the good copy is still held for half an hour', async (t) => {
  let next: unknown = dayAnswer(['a']);
  const f = await fixture(t, () => next);
  await f.resources.load(spec());
  next = dayAnswer([], ['calorie budget']);
  f.advance(20 * MIN);
  await f.resources.load(spec());
  assert.deepEqual(idsOf(f.resources.state(spec()).data), ['a']);
  f.advance(HELD_COPY_MS);
  await f.resources.load(spec());
  assert.deepEqual(idsOf(f.resources.state(spec()).data), []);
});

const trendsSpec = () => correlationSpec('energy-balance') as never;
const trends = (count: number, degraded?: string[]) => ({
  view: 'energy-balance',
  insight: 'Made-up insight',
  hasSufficientData: true,
  buckets: [{ label: '0–400', avg: 2, count }],
  ...(degraded ? { degraded } : {}),
});
const countOf = (data: unknown) => (data as { buckets: { count: number }[] } | null)?.buckets[0].count;

test('a write expires a figure view (energy balance) but does not end its hold, as on main', async (t) => {
  let next: unknown = trends(12);
  const f = await fixture(t, () => next);
  await f.resources.load(trendsSpec());
  f.resources.invalidate(['/api/health-trends']);
  next = trends(3, ['meal estimates']);
  await f.resources.load(trendsSpec());
  assert.equal(f.reads(), 2, 'it was read again');
  assert.equal(countOf(f.resources.state(trendsSpec()).data), 12);
});

test('a download that is marked keeps a good saved copy of a figure view, write or not', async (t) => {
  let next: unknown = trends(12);
  const f = await fixture(t, () => next);
  assert.equal(await f.resources.download(trendsSpec()), true);
  next = trends(3, ['meal estimates']);
  f.advance(5 * MIN);
  assert.equal(await f.resources.download(trendsSpec()), false, 'reported as not done');
  await f.resources.load(trendsSpec(), false, true);
  assert.equal(countOf(f.resources.state(trendsSpec()).data), 12, 'the saved good copy was kept');
  f.resources.invalidate(['/api/health-trends']);
  assert.equal(await f.resources.download(trendsSpec()), false, 'a figure view is held through a write');
});

test('a download past the hold takes the marked answer, and an unmarked download is unchanged', async (t) => {
  let next: unknown = trends(12);
  const f = await fixture(t, () => next);
  await f.resources.download(trendsSpec());
  next = trends(3, ['meal estimates']);
  f.advance(HELD_COPY_MS + MIN);
  assert.equal(await f.resources.download(trendsSpec()), true);
  next = trends(14);
  assert.equal(await f.resources.download(trendsSpec()), true);
});

test('the state says when the good copy shown was answered, and null when what is shown is not one', async (t) => {
  let next: unknown = trends(12);
  const f = await fixture(t, () => next);
  await f.resources.load(trendsSpec());
  assert.equal(f.resources.state(trendsSpec()).goodAt, noon);
  f.advance(20 * MIN);
  next = trends(3, ['meal estimates']);
  await f.resources.load(trendsSpec());
  assert.equal(f.resources.state(trendsSpec()).goodAt, noon, 'the held copy keeps its own time');
  f.advance(20 * MIN);
  await f.resources.load(trendsSpec());
  assert.equal(f.resources.state(trendsSpec()).goodAt, null, 'the marked answer is not a good copy');
});

// Review round 3. The write count is persisted, so the rule must hold when the copy is read back from
// disk: after a restart, and when the write landed before this view was first read in the process.
async function shared(t: { after: (f: () => void) => void }, reply: () => unknown) {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  let clock = noon;
  const connection = {
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => reply(),
    post: async () => ({}),
    put: async () => ({}),
    patch: async () => ({}),
    delete: async () => ({}),
  };
  return { advance: (ms: number) => (clock += ms), open: () => new WorkoutResources(scope, connection, () => clock) };
}

test('after a restart, a day log saved before the person\'s write is not held against a marked answer', async (t) => {
  let next: unknown = dayAnswer([]);
  let failing = false;
  const f = await shared(t, () => {
    if (failing) throw new Error('offline');
    return next;
  });
  const first = f.open();
  await first.load(spec());
  // The write lands, and the re-read that follows it fails: the disk still holds the pre-write copy.
  failing = true;
  await first.write('POST', '/api/workout-finish', {}, ['/api/day-log']).catch(() => undefined);
  await first.load(spec()).catch(() => undefined);
  failing = false;
  next = dayAnswer(['a'], ['calorie budget']);
  f.advance(3 * MIN);
  const restarted = f.open();
  await restarted.load(spec());
  assert.deepEqual(idsOf(restarted.state(spec()).data), ['a']);
});

test('a write that lands before the view is first read still ends the hold of its saved copy', async (t) => {
  let next: unknown = dayAnswer([]);
  const f = await shared(t, () => next);
  await f.open().load(spec());
  const cold = f.open();
  await cold.write('POST', '/api/workout-finish', {}, ['/api/day-log']);
  next = dayAnswer(['a'], ['calorie budget']);
  f.advance(3 * MIN);
  await cold.load(spec());
  assert.deepEqual(idsOf(cold.state(spec()).data), ['a']);
});

test('with no write, a restart still holds the good day log against a marked answer', async (t) => {
  let next: unknown = dayAnswer(['a']);
  const f = await shared(t, () => next);
  await f.open().load(spec());
  next = dayAnswer([], ['calorie budget']);
  f.advance(3 * MIN);
  const restarted = f.open();
  await restarted.load(spec());
  assert.deepEqual(idsOf(restarted.state(spec()).data), ['a']);
});

test('a good answer read after a write is held again against a later marked one', async (t) => {
  let next: unknown = dayAnswer([]);
  const f = await fixture(t, () => next);
  await f.resources.load(spec());
  await f.resources.write('POST', '/api/workout-finish', {}, ['/api/day-log']);
  next = dayAnswer(['a']);
  await f.resources.load(spec());
  assert.deepEqual(idsOf(f.resources.state(spec()).data), ['a']);
  // Nothing written since that good answer: a marked re-read (a health import expired the view) does
  // not replace it.
  next = dayAnswer([], ['sleep']);
  f.advance(20 * MIN);
  const before = f.reads();
  f.resources.invalidate(['/api/day-log'], undefined, { background: true });
  await f.resources.load(spec());
  assert.ok(f.reads() > before, 'the marked answer was read');
  assert.deepEqual(idsOf(f.resources.state(spec()).data), ['a']);
});

test('a write that lands while the saved day log is still being read ends its hold too', async (t) => {
  const db = sqliteFixture();
  t.after(() => db.connection.close());
  const scope = (await createLocalStorage(db.database)).account('https://example.com', 'one');
  const connection = (reply: () => unknown) => ({
    origin: 'https://example.com',
    userId: 'one',
    timezone: null,
    get: async () => reply(),
    post: async () => ({}),
    put: async () => ({}),
    patch: async () => ({}),
    delete: async () => ({}),
  });
  await new WorkoutResources(scope, connection(() => dayAnswer([])), () => noon).load(spec());
  // The next start reads the saved row slowly: the person's write lands before that read returns.
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const keys: string[] = await (scope as unknown as { keys: (prefix: string) => Promise<string[]> }).keys('');
  const rowKey = keys.find((key) => !key.includes('epoch'));
  assert.ok(rowKey, 'the day log was saved');
  let slowed = 0;
  const slow = new Proxy(scope, {
    get(target, name, receiver) {
      const value = Reflect.get(target, name, receiver);
      if (name !== 'get') return typeof value === 'function' ? value.bind(target) : value;
      return async (key: string) => {
        if (key === rowKey && slowed++ === 0) await gate;
        return target.get(key);
      };
    },
  });
  const cold = new WorkoutResources(slow, connection(() => dayAnswer(['a'], ['sleep'])), () => noon + 3 * MIN);
  const loading = cold.load(spec());
  await new Promise((resolve) => setTimeout(resolve, 30));
  await cold.write('POST', '/api/workout-finish', {}, ['/api/day-log']);
  release();
  await loading;
  await cold.load(spec());
  assert.equal(slowed > 0, true, 'the saved row was read through the slow path');
  assert.deepEqual(idsOf(cold.state(spec()).data), ['a']);
});

test('a figure view saved before a write is still held after a restart', async (t) => {
  const answer = (budgetKcal: number, degraded?: string[]) => ({ date: '2026-12-10', balance: { budgetKcal }, ...(degraded ? { degraded } : {}) });
  let next: unknown = answer(2500);
  let failing = false;
  const f = await shared(t, () => {
    if (failing) throw new Error('offline');
    return next;
  });
  const view = energySpec('2026-12-10') as never;
  const first = f.open();
  await first.load(view);
  failing = true;
  await first.write('POST', '/api/food-log', {}, ['/api/nutrition']).catch(() => undefined);
  await first.load(view).catch(() => undefined);
  failing = false;
  next = answer(1900, ['workouts']);
  f.advance(3 * MIN);
  const restarted = f.open();
  await restarted.load(view);
  const shown = restarted.state(view).data as { balance: { budgetKcal: number } } | null;
  assert.equal(shown?.balance.budgetKcal, 2500);
});
