import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4340: a draft is saved once after the typing pauses, and at once when the editor closes, its key
// changes or the app leaves the foreground. The real hook runs under react-dom in jsdom.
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

type Save = { key: string; value: unknown };
const saves: Save[] = [];
let failing = false;
state.resources = {
  connection: { origin: 'https://example.test', userId: 'u1' },
  draft: async () => null,
  saveDraft: async (key: string, value: unknown) => {
    if (failing) {
      throw new Error('disk full');
    }
    saves.push({ key, value });
  },
};
let result: {
  value: { n: number };
  setValue: (v: { n: number }) => void;
  error: string | null;
};
function Probe({ draftKey }: { draftKey: string }) {
  result = useWorkoutDraft(draftKey, { parse: (v: unknown) => v }, { n: 0 });
  return null;
}
const mount = async (draftKey: string) => {
  await dom.act(async () => dom.root.render(dom.h(Probe, { draftKey })));
  await dom.act(async () => dom.wait(10));
};
const settle = () => dom.act(async () => dom.wait(DRAFT_SAVE_DELAY_MS + 60));
const type = async (count: number, from = 1) => {
  for (let n = from; n < from + count; n++) {
    await dom.act(async () => result.setValue({ n }));
  }
};

test('ten keystrokes are saved once, with the last value', async () => {
  await mount('a');
  await settle(); // the load's own save
  saves.length = 0;
  await type(10);
  assert.equal(saves.length, 0, 'nothing is written while typing');
  await settle();
  assert.deepEqual(saves, [{ key: 'a', value: { n: 10 } }]);
});

test('closing the editor mid-pause saves what was typed', async () => {
  saves.length = 0;
  await type(3, 20);
  assert.equal(saves.length, 0);
  await dom.act(async () => dom.root.render(null));
  assert.deepEqual(saves, [{ key: 'a', value: { n: 22 } }]);
  await settle();
  assert.equal(saves.length, 1, 'and is not written again');
});

test('a key change saves the old key first', async () => {
  await mount('b');
  await settle();
  saves.length = 0;
  await type(2, 40);
  await mount('c');
  assert.deepEqual(saves[0], { key: 'b', value: { n: 41 } });
});

test('the app leaving the foreground saves at once', async () => {
  await mount('d');
  await settle();
  saves.length = 0;
  await type(2, 60);
  assert.equal(saves.length, 0);
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  await dom.act(async () => void document.dispatchEvent(new window.Event('visibilitychange')));
  assert.deepEqual(saves, [{ key: 'd', value: { n: 61 } }]);
});

test('a failed save still shows the notice', async () => {
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  await mount('e');
  await settle();
  failing = true;
  await type(1, 80);
  await settle();
  assert.match(result.error ?? '', /Could not save this draft/);
  failing = false;
});
