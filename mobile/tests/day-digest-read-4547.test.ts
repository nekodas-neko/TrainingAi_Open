// #4547. The end-of-day summary read: the kept draft is passed to the hold rule, only what the rule keeps
// is saved, and what the rule shows is what the sheet shows. Made-up text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HELD_COPY_MS } from '../src/features/workouts/data/WorkoutResources.ts';
import { readDayDigest, type DailyDigest } from '../src/features/nutrition/data/models.ts';

const date = '2026-12-10';
const now = Date.parse('2026-12-10T02:00:00Z');
const digest = (text: string, extra: Partial<DailyDigest> = {}): DailyDigest => ({ digest: text, date, ...extra });

type Resources = Parameters<typeof readDayDigest>[0];
function fake(kept: DailyDigest | null, reply: DailyDigest, writes = 0) {
  const saved: unknown[] = [];
  const keptShown: DailyDigest[] = [];
  return {
    saved,
    keptShown,
    resources: {
      draft: async () => kept,
      saveDraft: (_key: string, value: unknown) => saved.push(value),
      writeCount: async () => writes,
      connection: { post: async () => reply },
    },
    read: (resources: Resources, at = now) =>
      readDayDigest(resources, date, () => at, (k) => keptShown.push(k)),
  };
}

test('a marked answer shows the good kept copy and saves nothing', async () => {
  const f = fake(digest('good copy', { savedAt: now - 10 * 60_000 }), digest('lower steps', { degraded: ['treadmill steps'] }));
  const shown = await f.read(f.resources);
  assert.equal(shown?.digest, 'good copy');
  assert.deepEqual(f.saved, []);
  assert.equal(f.keptShown[0].digest, 'good copy', 'the kept copy is shown first');
});

test('a marked answer past half an hour, or with no kept copy, is shown and saved marked', async () => {
  const old = fake(digest('good copy', { savedAt: now - HELD_COPY_MS - 1 }), digest('lower steps', { degraded: ['treadmill steps'] }));
  assert.equal((await old.read(old.resources))?.digest, 'lower steps');
  assert.equal(old.saved.length, 1);
  const none = fake(null, digest('lower steps', { degraded: ['treadmill steps'] }));
  assert.equal((await none.read(none.resources))?.digest, 'lower steps');
  assert.equal(none.saved.length, 1);
});

test('a healthy answer is shown and saved with the time it was answered', async () => {
  const f = fake(digest('earlier', { savedAt: now - 60_000 }), digest('fresh'));
  const shown = await f.read(f.resources);
  assert.equal(shown?.digest, 'fresh');
  assert.deepEqual(f.saved, [{ digest: 'fresh', date, savedAt: now, holdEpoch: 0 }]);
});

test('an answer for another day is neither shown nor saved', async () => {
  const f = fake(null, digest('other', { date: '2026-12-09' }));
  assert.equal(await f.read(f.resources), null);
  assert.deepEqual(f.saved, []);
});

test('a kept copy from before the person\'s last write is not held, and one from after it is', async () => {
  const marked = digest('lower steps', { degraded: ['treadmill steps'] });
  const before = fake(digest('good copy', { savedAt: now - 10 * 60_000, holdEpoch: 3 }), marked, 4);
  assert.equal((await before.read(before.resources))?.digest, 'lower steps');
  const after = fake(digest('good copy', { savedAt: now - 10 * 60_000, holdEpoch: 4 }), marked, 4);
  assert.equal((await after.read(after.resources))?.digest, 'good copy');
});
