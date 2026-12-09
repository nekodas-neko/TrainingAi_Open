import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import type { AccountConnection } from '../src/features/account/session.ts';
import { WorkoutResources } from '../src/features/workouts/data/WorkoutResources.ts';

// #4432: while someone types in Log Food or the recipe ingredient picker, the server is asked only
// once the typing pauses, at two or more characters, and the previous term's rows stay until the
// new term's arrive. The real hook runs under react-dom in jsdom against a real WorkoutResources.
const provider = here('../../src/features/workouts/data/WorkoutDataProvider.tsx');
const stubs = here('./food-search-stubs.ts');
const dom = await loadDom([
  {
    from: provider,
    to: stubs,
    specifiers: [
      'expo-crypto',
      '../../account/AccountProvider',
      '../../../core/storage/StorageProvider',
      '../WorkoutProvider',
      '../../../core/sync/resume',
    ],
  },
]);
const { WorkoutResourcesProvider } = await import(provider);
const { useFoodSearch, SEARCH_PAUSE_MS } = await import(
  here('../../src/features/nutrition/data/useFoodSearch.ts')
);

type Call = { path: string; q: string };
const calls: Call[] = [];
const waiting = new Map<string, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
const scan = (name: string) => ({
  name, servingSizeG: 100, calories: 100, proteinG: 1, carbsG: 1, fatG: 1,
});
const connection = {
  origin: 'https://example.test',
  userId: 'u1',
  timezone: 'Australia/Brisbane',
  get: (path: string, query: Record<string, string> = {}) => {
    calls.push({ path, q: query.q ?? '' });
    if (path === '/api/nutrition/food-items') return Promise.resolve([]);
    return new Promise((resolve, reject) => waiting.set(query.q ?? '', { resolve, reject }));
  },
  post: async () => ({}),
} as unknown as AccountConnection;
const searches = () => calls.filter((c) => c.path === '/api/nutrition/food-search');
const answer = (q: string, names: string[]) =>
  dom.act(async () => {
    waiting.get(q)!.resolve({ results: names.map(scan) });
    await Promise.resolve();
  });
const fail = (q: string) =>
  dom.act(async () => {
    waiting.get(q)!.reject(new TypeError('offline'));
    await Promise.resolve();
  });

type Hook = ReturnType<typeof useFoodSearch>;
let latest: Hook;
let setQuery: (v: string) => void;
function Probe() {
  const [query, set] = (globalThis as any).React.useState('');
  setQuery = set;
  latest = useFoodSearch(query, true, 'AU');
  return null;
}
const React = await import('react');
(globalThis as any).React = React;
const memory = new Map<string, string>();
const resources = new WorkoutResources(
  {
    get: async (k) => memory.get(k) ?? null,
    set: async (k, v) => void memory.set(k, v),
    remove: async (k) => void memory.delete(k),
  },
  connection,
);
await dom.act(async () =>
  dom.root.render(dom.h(WorkoutResourcesProvider, { resources }, dom.h(Probe))),
);
await dom.act(async () => dom.wait(20));

mock.timers.enable({ apis: ['setTimeout'] });
after(async () => {
  mock.timers.reset();
  await dom.act(async () => dom.root.render(null));
});
const type = (value: string) => dom.act(async () => setQuery(value));
const pass = (ms: number) =>
  dom.act(async () => {
    mock.timers.tick(ms);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
const names = () => latest.database?.results.map((r: { name: string }) => r.name) ?? [];

test('the first rows stay until the next term answers', async () => {
  await type('chic');
  await pass(SEARCH_PAUSE_MS + 1);
  assert.deepEqual(searches().map((c) => c.q), ['chic']);
  await answer('chic', ['Chicken']);
  assert.deepEqual(names(), ['Chicken']);
  await pass(500);
  await type('chick');
  await pass(SEARCH_PAUSE_MS + 1);
  assert.deepEqual(searches().map((c) => c.q), ['chic', 'chick']);
  assert.deepEqual(names(), ['Chicken'], 'held while "chick" is in flight');
  await answer('chick', ['Chicken thigh']);
  assert.deepEqual(names(), ['Chicken thigh']);
});

test('a failed read shows its error and no rows, and the next term starts clean', async () => {
  await type('rice');
  await pass(SEARCH_PAUSE_MS + 1);
  await fail('rice');
  assert.equal(names().length, 0);
  assert.ok(latest.error);
});

test('clearing the box clears the rows at once', async () => {
  await type('chick');
  await pass(SEARCH_PAUSE_MS + 1);
  assert.deepEqual(names(), ['Chicken thigh']);
  await type('');
  assert.deepEqual(names(), []);
  assert.equal(latest.error, null);
});

test('one character makes no request, however long the pause', async () => {
  const before = calls.length;
  await type('o');
  await pass(SEARCH_PAUSE_MS * 3);
  assert.equal(calls.length, before);
});

// A two-character term can be a whole name, and the phone holds only part of the saved library.
for (const word of ['Öl', '牛奶']) {
  test(`a two-character term is searched once it settles: ${word}`, async () => {
    const before = calls.length;
    await type(word);
    await pass(SEARCH_PAUSE_MS + 1);
    assert.deepEqual(
      calls.slice(before).map((c) => `${c.path} ${c.q}`).sort(),
      [`/api/nutrition/food-items ${word}`, `/api/nutrition/food-search ${word}`],
    );
    await answer(word, ['Found']);
    assert.deepEqual(names(), ['Found']);
  });
}

test('a cleared box does not get the old rows back when typing starts again', async () => {
  await type('chick');
  await pass(SEARCH_PAUSE_MS + 1);
  assert.deepEqual(names(), ['Chicken thigh']);
  await type('');
  await pass(100);
  await type('to');
  assert.deepEqual(names(), [], 'before the pause ends');
  await pass(SEARCH_PAUSE_MS - 1);
  assert.deepEqual(names(), [], 'still nothing just before the pause ends');
  await pass(2);
  assert.deepEqual(names(), [], 'the new term is in flight');
  await answer('to', ['Tofu']);
  assert.deepEqual(names(), ['Tofu']);
});

test('the last term\'s error is not shown under a new one', async () => {
  await type('rice');
  await pass(SEARCH_PAUSE_MS + 1);
  assert.ok(latest.error, 'the failed read is remembered for its own term');
  await type('rice p');
  assert.equal(latest.error, null);
  assert.deepEqual(names(), []);
  await type('');
});

test('typing faster than the pause makes at most one request', async () => {
  const before = searches().length;
  for (const value of 'bananas'.split('').map((_, i, all) => all.slice(0, i + 1).join(''))) {
    await type(value);
    await pass(150);
  }
  assert.equal(searches().length, before, 'nothing while typing');
  await pass(SEARCH_PAUSE_MS);
  assert.deepEqual(searches().slice(before).map((c) => c.q), ['bananas']);
  await answer('bananas', ['Banana']);
});

test('a term the box no longer holds when its pause ends is never sent', async () => {
  const before = searches().length;
  await type('pasta');
  await pass(200);
  await type('p');
  await pass(SEARCH_PAUSE_MS * 2);
  assert.equal(searches().length, before);
});

test('a slow reply for an old term never overwrites a newer one', async () => {
  await type('milk');
  await pass(SEARCH_PAUSE_MS + 1);
  await type('milks');
  await pass(SEARCH_PAUSE_MS + 1);
  await answer('milks', ['New milk']);
  await answer('milk', ['Old milk']);
  assert.deepEqual(names(), ['New milk']);
});

test('"chicken breast" typed with two 500 ms pauses spends one search', async () => {
  const before = searches().length;
  const keys = async (from: string, to: string) => {
    for (let i = from.length + 1; i <= to.length; i++) {
      await type(to.slice(0, i));
      await pass(150);
    }
  };
  await type('');
  await keys('', 'chick');
  await pass(500 - 150);
  await keys('chick', 'chicken');
  await pass(500 - 150);
  await keys('chicken', 'chicken breast');
  await pass(SEARCH_PAUSE_MS);
  assert.deepEqual(searches().slice(before).map((c) => c.q), ['chicken breast']);
});
