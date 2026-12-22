// #4547. One lifecycle check for a saved view whose server answer can be marked (`degraded`): the same
// six rules the energy and trends views already keep, run against any spec so every view this issue
// names is held to them the same way. Not a test file itself (the runner only takes `*.test.ts`).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLocalStorage } from '../src/core/storage/LocalStorage.ts';
import { HELD_COPY_MS, WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';
import { expireInBackground, healthReadPaths, nightLandedPaths } from '../src/core/sync/health-invalidation.ts';
import { sqliteFixture } from './storage-fixture.ts';

export const noon = Date.parse('2026-12-10T02:00:00Z'); // noon in Brisbane

type AnySpec = { path: string; ttl?: number; writeEndsHold?: boolean; schema: { parse(data: unknown): unknown }; degraded?(data: never): boolean };

export type HeldCase = {
  name: string;
  /** The spec under test; built fresh for each call, as a screen does. */
  spec: () => AnySpec;
  /** A healthy answer carrying `mark`, and a marked one carrying its own `mark` and the named reads. */
  healthy: (mark: number) => unknown;
  marked: (mark: number, names: string[]) => unknown;
  /** Reads the number a test put in an answer back out of what the view holds. */
  markOf: (data: unknown) => number | undefined;
  names?: string[];
};

async function fixture(t: { after: (f: () => void) => void }, replies: () => unknown) {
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

/** Registers the lifecycle tests for one view under `#4547 <name>`. */
export function heldViewLifecycle(c: HeldCase) {
  const names = c.names ?? ['steps'];
  const spec = () => c.spec() as never;
  const ttl = c.spec().ttl ?? 300_000;
  // Past the view's own freshness (so a load makes a real read) and inside the hold; a view that stays
  // fresh for longer than the hold is read on request instead, which is the same read.
  const reread = async (r: WorkoutResources, f: Awaited<ReturnType<typeof fixture>>) => {
    if (ttl + 60_000 < HELD_COPY_MS) {
      f.advance(ttl + 60_000);
      await r.load(spec());
    } else {
      f.advance(5 * 60_000);
      await r.load(spec(), true);
    }
  };

  test(`#4547 ${c.name}: the view keeps the mark and says a marked answer is partial`, () => {
    const parsed = c.spec().schema.parse(c.marked(1, names));
    assert.equal(typeof c.spec().degraded, 'function', 'the spec has a degraded hook');
    assert.equal(c.spec().degraded!(parsed as never), true);
    assert.equal(c.spec().degraded!(c.spec().schema.parse(c.healthy(1)) as never), false);
  });

  test(`#4547 ${c.name}: a marked answer never replaces the good copy, on screen or saved`, async (t) => {
    let next: unknown = c.healthy(12);
    const f = await fixture(t, () => next);
    const resources = f.open();
    await resources.load(spec());
    assert.equal(c.markOf(resources.state(spec()).data), 12);
    next = c.marked(3, names);
    await reread(resources, f);
    assert.equal(f.reads(), 2, 'the marked answer was read');
    assert.equal(c.markOf(resources.state(spec()).data), 12);
    assert.equal(resources.state(spec()).error, null);
    // A restart reads the disk: the marked answer was not written over the good copy.
    const restarted = f.open();
    await restarted.load(spec(), false, true);
    assert.equal(c.markOf(restarted.state(spec()).data), 12);
  });

  test(`#4547 ${c.name}: with no good copy the marked answer is shown, then a healthy one replaces it`, async (t) => {
    let next: unknown = c.marked(3, names);
    const f = await fixture(t, () => next);
    const resources = f.open();
    await resources.load(spec());
    assert.equal(c.markOf(resources.state(spec()).data), 3);
    assert.equal(resources.state(spec()).loading, false, 'not a spinner that does not end');
    next = c.healthy(14);
    f.advance(31_000);
    await resources.load(spec(), true);
    assert.equal(c.markOf(resources.state(spec()).data), 14);
  });

  test(`#4547 ${c.name}: after half an hour the marked answer shows`, async (t) => {
    let next: unknown = c.healthy(12);
    const f = await fixture(t, () => next);
    const resources = f.open();
    await resources.load(spec());
    f.advance(HELD_COPY_MS + 60_000);
    next = c.marked(3, names);
    await resources.load(spec(), true);
    assert.equal(f.reads(), 2);
    assert.equal(c.markOf(resources.state(spec()).data), 3);
  });

  test(`#4547 ${c.name}: an unmarked answer is read, shown and saved exactly as before`, async (t) => {
    let next: unknown = c.healthy(12);
    const f = await fixture(t, () => next);
    const resources = f.open();
    await resources.load(spec());
    next = c.healthy(13);
    // Inside the freshness window nothing is read.
    f.advance(30_000);
    await resources.load(spec());
    assert.equal(f.reads(), 1, 'a fresh view is not read again');
    await reread(resources, f);
    assert.equal(f.reads(), 2);
    assert.equal(c.markOf(resources.state(spec()).data), 13);
    const restarted = f.open();
    await restarted.load(spec(), false, true);
    assert.equal(c.markOf(restarted.state(spec()).data), 13);
  });

  test(`#4547 ${c.name}: a saved marked copy is read again when opened; a good one is trusted`, async (t) => {
    const step = Math.min(60_000, Math.floor(ttl / 4));
  let next: unknown = c.marked(3, names);
    const f = await fixture(t, () => next);
    await f.open().load(spec());
    assert.equal(f.reads(), 1);
    f.advance(step);
    await f.open().load(spec());
    assert.equal(f.reads(), 2, 'the marked copy is read again');
    next = c.healthy(12);
    f.advance(step);
    await f.open().load(spec());
    assert.equal(f.reads(), 3);
    f.advance(step);
    await f.open().load(spec());
    assert.equal(f.reads(), 3, 'a good saved copy is trusted');
  });

  test(`#4547 ${c.name}: the person's own write ${c.spec().writeEndsHold ? 'ends' : 'does not end'} the hold`, async (t) => {
    let next: unknown = c.healthy(12);
    const f = await fixture(t, () => next);
    const resources = f.open();
    await resources.load(spec());
    resources.invalidate([c.spec().path]);
    next = c.marked(3, names);
    f.advance(3 * 60_000);
    await resources.load(spec());
    assert.equal(f.reads(), 2, 'the expired view was read again');
    // A view that lists what the person did shows the new answer; a figure view keeps the good copy, on
    // screen and on disk, as `main` does for the energy view.
    const expected = c.spec().writeEndsHold ? 3 : 12;
    assert.equal(c.markOf(resources.state(spec()).data), expected);
    const restarted = f.open();
    await restarted.load(spec(), false, true);
    assert.equal(c.markOf(restarted.state(spec()).data), expected);
  });

  test(`#4547 ${c.name}: a background invalidation never ends the hold`, async (t) => {
    let next: unknown = c.healthy(12);
    const f = await fixture(t, () => next);
    const resources = f.open();
    await resources.load(spec());
    f.advance(3 * 60_000);
    // What a health import and a night landing expire, plus this view's own path, through the real helper.
    expireInBackground(resources, [...healthReadPaths, ...nightLandedPaths, c.spec().path]);
    next = c.marked(3, names);
    await resources.load(spec());
    assert.equal(f.reads(), 2, 'the expired view was still read again');
    f.advance(7 * 60_000);
    await resources.load(spec(), true);
    f.advance(15 * 60_000);
    await resources.load(spec(), true);
    assert.equal(c.markOf(resources.state(spec()).data), 12, 'the good copy is still shown at +25 minutes');
    const restarted = f.open();
    await restarted.load(spec(), false, true);
    assert.equal(c.markOf(restarted.state(spec()).data), 12, 'and is still the saved one');
  });
}
