// What refreshes a view is whether someone is reading it for real now: two components on one key,
// through the real hook, one reading and one only peeking at the phone's copy.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { z } from 'zod';
import { here, loadDom } from './fixtures/dom-harness.ts';

const provider = here('../../src/features/workouts/data/WorkoutDataProvider.tsx');
const dom = await loadDom([
  { from: provider, to: here('./trials-meals-real-reads-stubs.ts'), specifiers: ['../../account/AccountProvider', '../../../core/storage/StorageProvider', '../WorkoutProvider', 'expo-crypto', '../../../core/sync/resume'] },
]);
const { WorkoutResources } = await import('../src/features/workouts/data/WorkoutResources.ts');
const { WorkoutResourcesProvider, useWorkoutResource } = await import(provider);

const spec = { path: '/api/zone-minutes', query: { from: '2026-01-09', to: '2026-01-15' }, schema: z.object({ n: z.number() }) };
function Reader({ enabled }: { enabled: boolean }) {
  useWorkoutResource(spec, enabled);
  return null;
}
type Readers = [string, boolean][];
const settle = () => dom.act(async () => dom.wait(20));

async function rig() {
  const disk = new Map<string, string>();
  let reads = 0;
  let down = false;
  let now = Date.now();
  const resources = new WorkoutResources(
    {
      get: async (k: string) => disk.get(k) ?? null,
      set: async (k: string, v: string) => void disk.set(k, v),
      remove: async (k: string) => void disk.delete(k),
      keys: async (prefix: string) => [...disk.keys()].filter((k) => k.startsWith(prefix)),
    } as never,
    {
      origin: 'https://x.test', userId: 'u1', timezone: 'UTC',
      get: async () => {
        reads++;
        if (down) throw new Error('down');
        return { n: reads };
      },
      post: async () => ({}),
    } as never,
    () => now,
    () => '00000000-0000-4000-8000-000000000001',
  );
  await dom.act(async () => dom.root.render(null));
  const show = async (readers: Readers) => {
    await dom.act(async () =>
      dom.root.render(
        dom.h(WorkoutResourcesProvider, { resources }, ...readers.map(([key, enabled]) => dom.h(Reader, { key, enabled }))),
      ),
    );
    await settle();
  };
  const counted = async (run: () => Promise<unknown>) => {
    now += 10 * 60_000;
    const before = reads;
    await dom.act(async () => void (await run()));
    await settle();
    return reads - before;
  };
  /** How many requests a pull, a resume and a retry after a failed read each make. */
  const passes = async () => {
    const pull = await counted(() => resources.refreshScreen(() => true));
    const resume = await counted(() => resources.refreshVisible());
    // Leave a failed read behind, so the retry pass has something to try.
    down = true;
    await counted(() => resources.load(spec, true));
    const retry = await counted(() => resources.retryFailed());
    down = false;
    return { pull, resume, retry };
  };
  return { show, passes, resources, counted };
}
const once = { pull: 1, resume: 1, retry: 1 };
const read: [string, boolean] = ['read', true];
const peek: [string, boolean] = ['peek', false];

for (const readers of [[read, peek], [peek, read]]) {
  const order = readers.map(([name]) => name).join(' then ');
  test(`${order}: reading and peeking together, each pass reads once`, async () => {
    const r = await rig();
    await r.show([readers[0]]);
    await r.show(readers);
    assert.deepEqual(await r.passes(), once);
  });
}

// `passes` ends its retry with a forced load to leave a failure behind, which is a read of its own,
// so the closed cases count the pull and the resume, then retry without it.
async function closed(r: Awaited<ReturnType<typeof rig>>) {
  return [
    await r.counted(() => r.resources.refreshScreen(() => true)),
    await r.counted(() => r.resources.refreshVisible()),
    await r.counted(() => r.resources.retryFailed()),
  ];
}

for (const readers of [[read, peek], [peek, read]]) {
  const order = readers.map(([name]) => name).join(' then ');
  for (const [how, after] of [['turns off', [peek, ['read', false] as [string, boolean]]], ['unmounts', [peek]]] as const) {
    test(`${order}: the reading one ${how}, and nothing reads; it comes back, and they do`, async () => {
      const r = await rig();
      await r.show([readers[0]]);
      await r.show(readers);
      // A failure is left behind for the retry pass to find.
      await r.passes();
      await r.show([...after]);
      assert.deepEqual(await closed(r), [0, 0, 0]);
      await r.show([peek, read]);
      assert.deepEqual(await r.passes(), once);
    });
  }
}

test('two readers for real, one leaves: still read', async () => {
  const r = await rig();
  await r.show([read, ['other', true], peek]);
  await r.show([read, peek]);
  assert.deepEqual(await r.passes(), once);
});

after(async () => {
  await dom.act(async () => dom.root.render(null));
});
