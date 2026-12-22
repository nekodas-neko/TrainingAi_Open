import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// The draft hook reads its resources, schema and initial value through a ref: the callers rebuild
// all three on every render, and that must neither reload the draft (which would reset an edit in
// progress) nor repeat a save. The real hook runs here under react-dom in jsdom.
const hook = here('../../src/features/workouts/data/useWorkoutDraft.ts');
const stubs = here('./workout-draft-stubs.ts');
const dom = await loadDom([
  {
    from: hook,
    to: stubs,
    specifiers: ['./WorkoutDataProvider', '../../../core/reporting/index.ts'],
  },
]);
const { useWorkoutDraft, DRAFT_SAVE_DELAY_MS } = await import(hook);
const { state } = await import('./fixtures/workout-draft-stubs.ts');

const calls = { draft: 0, saved: [] as unknown[] };
const makeResources = () => ({
  connection: { origin: 'https://example.test', userId: 'u1' },
  draft: async () => {
    calls.draft++;
    return null;
  },
  draftClearCount: () => 0,
  saveDraft: async (_key: string, value: unknown) => {
    calls.saved.push(value);
  },
});
let hookResult: { value: { n: number }; setValue: (v: { n: number }) => void; ready: boolean };
function Probe({ draftKey }: { draftKey: string }) {
  hookResult = useWorkoutDraft(draftKey, { parse: (v: unknown) => v }, { n: 0 });
  return null;
}
const render = async (draftKey = 'k') => {
  // A new resources object on every render, with the same connection identity.
  state.resources = makeResources();
  await dom.act(async () => dom.root.render(dom.h(Probe, { draftKey })));
  await dom.act(async () => dom.wait(10));
};

test('re-rendering with new resources, schema and initial objects does not reload or resave the draft', async () => {
  await render();
  assert.equal(calls.draft, 1);
  assert.equal(hookResult.ready, true);
  const savedAfterLoad = calls.saved.length;
  await render();
  await render();
  assert.equal(calls.draft, 1);
  assert.equal(calls.saved.length, savedAfterLoad);
});

test('an edit is saved once, and a later re-render neither resets nor repeats it', async () => {
  const before = calls.saved.length;
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await dom.act(async () => hookResult.setValue({ n: 5 }));
    await dom.act(async () => void mock.timers.tick(DRAFT_SAVE_DELAY_MS + 50));
  } finally {
    mock.timers.reset();
  }
  assert.equal(calls.saved.length, before + 1);
  assert.deepEqual(calls.saved.at(-1), { n: 5 });
  await render();
  await render();
  assert.equal(calls.draft, 1);
  assert.deepEqual(hookResult.value, { n: 5 });
  assert.equal(calls.saved.length, before + 1);
});

test('a different key does load again', async () => {
  await render('other');
  assert.equal(calls.draft, 2);
});
