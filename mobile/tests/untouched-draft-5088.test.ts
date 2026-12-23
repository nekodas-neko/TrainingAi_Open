import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { z } from 'zod';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { mergeDraft, savedForm } from '../src/features/workouts/data/draft-rules.ts';

// #5088: a form that was only looked at keeps nothing, and a draft never puts old saved data back
// over newer. The real hook and the real draft storage run here; every value is made up.
const hook = here('../../src/features/workouts/data/useWorkoutDraft.ts');
const dom = await loadDom([
  { from: hook, to: here('./workout-draft-stubs.ts'), specifiers: ['./WorkoutDataProvider', '../../../core/reporting/index.ts'] },
]);
const { useWorkoutDraft, DRAFT_SAVE_DELAY_MS } = await import(hook);
const { state } = await import('./fixtures/workout-draft-stubs.ts');
const { WorkoutResources } = await import(here('../../src/features/workouts/data/WorkoutResources.ts'));

const disk = new Map<string, string>();
// Set by a test to hold the draft read back, as slow storage would.
let held: Promise<void> | undefined;
const resources = new WorkoutResources(
  {
    get: async (k: string) => {
      const found = disk.get(k) ?? null;
      await held;
      return found;
    },
    set: async (k: string, v: string) => void disk.set(k, v),
    remove: async (k: string) => void disk.delete(k),
  } as never,
  { origin: 'https://made-up.test', userId: 'made-up-user' } as never,
);
state.resources = resources;

const Goals = z.object({ steps: z.string(), water: z.string(), title: z.string() });
type Goals = z.infer<typeof Goals>;
const goals = (steps: string, water = '2000', title = 'Plan') => ({ steps, water, title });
const RULES = savedForm<Goals>((d) => [d.title]);

let draft: { value: Goals; setValue: (v: Goals) => void; ready: boolean };
function Form({ saved, rules }: { saved: Goals; rules: object }) {
  draft = useWorkoutDraft('form', Goals, saved, rules);
  return null;
}
const render = (saved: Goals, rules: object = RULES) =>
  dom.act(async () => {
    dom.root.render(dom.h(Form, { saved, rules }));
    await dom.wait(10);
  });
const close = () => dom.act(async () => dom.root.render(null));
// The last form closes first: what it was still waiting to write is not the next test's.
const reset = async () => {
  await close();
  disk.clear();
};
const open = async (saved: Goals, rules?: object) => {
  await close();
  await render(saved, rules);
  assert.equal(draft.ready, true);
};
const type = (value: Goals) => dom.act(async () => draft.setValue(value));
const pause = () => dom.act(async () => dom.wait(DRAFT_SAVE_DELAY_MS + 60));
const stored = () => disk.get('workout-draft.v1:form');
after(close);

test('opening and closing a form writes nothing, so it shows the newer saved data next time', async () => {
  await reset();
  await open(goals('2400'));
  await pause();
  await close();
  assert.equal(stored(), undefined);
  await open(goals('2100'));
  assert.equal(draft.value.steps, '2100');
});

test('an edit over data that has not changed comes back', async () => {
  await reset();
  await open(goals('2400'));
  await type(goals('2500'));
  await open(goals('2400'));
  assert.deepEqual(draft.value, goals('2500'));
});

test('an edit over data that has changed keeps the changed field and takes the rest', async () => {
  await reset();
  await open(goals('2400', '2000'));
  await type(goals('2400', '3000'));
  await open(goals('2100', '2000'));
  assert.deepEqual(draft.value, goals('2100', '3000'));
});

test('undoing an edit leaves no draft behind', async () => {
  await reset();
  await open(goals('2400'));
  await type(goals('2500'));
  await pause();
  assert.notEqual(stored(), undefined);
  await type(goals('2400'));
  await close();
  assert.equal(stored(), undefined);
});

test('saved data that arrives late fills an untouched form and leaves what was typed', async () => {
  await reset();
  await open(goals('', ''));
  await render(goals('2400', '2000'));
  assert.deepEqual(draft.value, goals('2400', '2000'));
  await open(goals('', ''));
  await type(goals('', '900'));
  await render(goals('2400', '2000'));
  assert.deepEqual(draft.value, goals('2400', '900'));
});

test('once a save has landed, a later change to the saved data is followed', async () => {
  await reset();
  await open(goals('2400'));
  await type(goals('2500'));
  await render(goals('2500'));
  await render(goals('2100'));
  assert.equal(draft.value.steps, '2100');
});

test('a draft from before seeds is dropped unless it holds typed text the saved data lacks', async () => {
  await reset();
  disk.set('workout-draft.v1:form', JSON.stringify(goals('2400')));
  await open(goals('2100'));
  assert.equal(draft.value.steps, '2100');
  disk.set('workout-draft.v1:form', JSON.stringify(goals('2400', '2000', 'Spring block')));
  await open(goals('2100'));
  assert.deepEqual(draft.value, goals('2400', '2000', 'Spring block'));
});

test('a new item’s draft from before seeds is kept', async () => {
  await reset();
  disk.set('workout-draft.v1:form', JSON.stringify(goals('2400')));
  await open(goals(''), {});
  assert.equal(draft.value.steps, '2400');
});

for (const [kind, rules] of [['typed text', RULES], ['no typed text', savedForm<Goals>()]] as const) {
  test(`an old draft that is not used is removed, so it cannot come back later (${kind})`, async () => {
    await reset();
    disk.set('workout-draft.v1:form', JSON.stringify(goals('2400')));
    await open(goals('2400'), rules);
    await close();
    assert.equal(stored(), undefined);
    await open(goals('2400', '2000', 'Renamed'), rules);
    assert.deepEqual(draft.value, goals('2400', '2000', 'Renamed'));
  });
}

test('removing an unused draft leaves what is typed while and after it is read', async () => {
  await reset();
  disk.set('workout-draft.v1:form', JSON.stringify(goals('2400')));
  let release = () => {};
  held = new Promise<void>((resolve) => (release = resolve));
  await close();
  await render(goals('2400'));
  await type(goals('2500'));
  await dom.act(async () => {
    release();
    await dom.wait(10);
  });
  held = undefined;
  assert.equal(draft.value.steps, '2500');
  await type(goals('2600'));
  await close();
  await open(goals('2400'));
  assert.equal(draft.value.steps, '2600');
});

test('rows are merged by id: a swapped exercise and an edited set count both survive', () => {
  const row = (id: string, name: string, sets: number) => ({ id, name, sets });
  const seed = { rows: [row('a', 'Squat', 3), row('b', 'Press', 3)] };
  const mine = { rows: [row('a', 'Squat', 5), row('b', 'Press', 3), { name: 'Curl', sets: 2 }] };
  const saved = { rows: [row('a', 'Squat', 3), row('b', 'Incline press', 3)] };
  assert.deepEqual(mergeDraft<{ rows: object[] }>(seed, mine, saved), {
    rows: [row('a', 'Squat', 5), row('b', 'Incline press', 3), { name: 'Curl', sets: 2 }],
  });
  // A row the person removed stays removed; one removed elsewhere that they changed is kept.
  assert.deepEqual(mergeDraft(seed, { rows: [seed.rows[1]] }, saved), { rows: [saved.rows[1]] });
  assert.deepEqual(mergeDraft(seed, mine, { rows: [saved.rows[1]] }).rows[0], row('a', 'Squat', 5));
});

type Placed = { id: string; position: number; sets: number; supersetGroup?: number | null };
const placed = (...ids: string[]): { rows: Placed[] } => ({
  rows: ids.map((id, position) => ({ id, position, sets: 3 })),
});
const ids = (merged: { rows: Placed[] }) => merged.rows.map((row) => row.id);

test('a row they removed stays removed when another row’s removal renumbered it', () => {
  const merged = mergeDraft(
    placed('a', 'b', 'c'),
    { rows: placed('a', 'b', 'c').rows.slice(0, 2) },
    placed('b', 'c'),
  );
  assert.deepEqual(ids(merged), ['b']);
});

test('a row removed elsewhere goes when they only reordered, and their order stands', () => {
  const merged = mergeDraft(placed('a', 'b', 'c'), placed('b', 'c', 'a'), placed('a', 'c'));
  assert.deepEqual(ids(merged), ['c', 'a']);
});

test('a renumbered set number is not a change either', () => {
  const set = (id: string, setNumber: number) => ({ id, setNumber, reps: 8 });
  const merged = mergeDraft(
    { sets: [set('a', 1), set('b', 2), set('c', 3)] },
    { sets: [set('a', 1), set('b', 2)] },
    { sets: [set('b', 1), set('c', 2)] },
  );
  assert.deepEqual(merged.sets.map((row) => row.id), ['b']);
});

test('losing a superset partner is not a change to the row; unlinking the pair is', () => {
  const pair = (rows: [string, number | null][]) => ({
    rows: rows.map(([id, supersetGroup], position) => ({ id, position, sets: 3, supersetGroup })),
  });
  const seed = pair([['a', 0], ['b', 0]]);
  // They removed a, which unlinked b; b was removed elsewhere, which unlinked a.
  assert.deepEqual(ids(mergeDraft(seed, pair([['b', null]]), pair([['a', null]]))), []);
  // They unlinked the pair by hand, so it is kept.
  assert.deepEqual(ids(mergeDraft(seed, pair([['a', null], ['b', null]]), pair([]))), ['a', 'b']);
});

type Sets = { sets: { id?: string; setNumber: number; reps: number }[] };
const sets = (...rows: [string | undefined, number, number][]): Sets => ({
  sets: rows.map(([id, setNumber, reps]) => ({ ...(id && { id }), setNumber, reps })),
});

test('a new set whose save landed but reported a failure is not stored twice', () => {
  const merged = mergeDraft(
    sets(['a', 1, 8]),
    sets(['a', 1, 8], [undefined, 2, 5]),
    sets(['a', 1, 8], ['n', 2, 5]),
  );
  assert.deepEqual(merged, sets(['a', 1, 8], ['n', 2, 5]));
});

test('two identical new sets both stay, landed or not', () => {
  const seed = sets(['a', 1, 8]);
  const mine = sets(['a', 1, 8], [undefined, 2, 5], [undefined, 3, 5]);
  const both = mergeDraft(seed, mine, sets(['a', 1, 8], ['n', 2, 5], ['o', 3, 5]));
  assert.deepEqual(both, sets(['a', 1, 8], ['n', 2, 5], ['o', 3, 5]));
  // Another device changed set a, and neither of the two has been saved.
  assert.equal(mergeDraft(seed, mine, sets(['a', 1, 10])).sets.length, 3);
  // Only one landed.
  assert.equal(mergeDraft(seed, mine, sets(['a', 1, 8], ['n', 2, 5])).sets.length, 3);
});

test('a copy of a set already there is a new set, not the one it copies', () => {
  const merged = mergeDraft(sets(['a', 1, 8]), sets(['a', 1, 8], [undefined, 2, 8]), sets(['a', 1, 10]));
  assert.equal(merged.sets.length, 2);
});
