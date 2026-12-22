import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';
import { claimDraft, draftAccount } from '../src/features/workouts/data/draft-claims.ts';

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
const clears = new Map<string, number>();
state.resources = {
  draftClearCount: (key: string) => clears.get(key) ?? 0,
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
// The mount's own load-save runs on real timers; once it has settled a test calls `fake()` so the
// pause is stepped by `settle` with no real waiting. The harness's `wait` needs real timers, so
// `real()` goes back before the next mount.
const realSettle = () => dom.act(async () => dom.wait(DRAFT_SAVE_DELAY_MS + 60));
const fake = () => mock.timers.enable({ apis: ['setTimeout'] });
const real = () => mock.timers.reset();
const settle = () => dom.act(async () => void mock.timers.tick(DRAFT_SAVE_DELAY_MS + 60));
afterEach(real);
const type = async (count: number, from = 1) => {
  for (let n = from; n < from + count; n++) {
    await dom.act(async () => result.setValue({ n }));
  }
};

test('ten keystrokes are saved once, with the last value', async () => {
  await mount('a');
  await realSettle();
  fake(); // the load's own save
  saves.length = 0;
  await type(10);
  assert.equal(saves.length, 0, 'nothing is written while typing');
  await settle();
  assert.deepEqual(saves, [{ key: 'a', value: { n: 10 } }]);
});

test('closing the editor mid-pause saves what was typed', async () => {
  fake();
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
  await realSettle();
  fake();
  saves.length = 0;
  await type(2, 40);
  real(); // the harness's mount waits on a real timer
  await mount('c');
  assert.deepEqual(saves[0], { key: 'b', value: { n: 41 } });
});

test('the app leaving the foreground saves at once', async () => {
  await mount('d');
  await realSettle();
  fake();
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
  await realSettle();
  fake();
  failing = true;
  await type(1, 80);
  await settle();
  assert.match(result.error ?? '', /Could not save this draft/);
  failing = false;
});

// A clear (submit, ✕, Back, discard) must beat a save still waiting out its pause. FoodLogger's
// abandon() is this sequence: change, clearDraft, close the sheet.
const clear = (key: string) => clears.set(key, (clears.get(key) ?? 0) + 1);

test('clear then unmount inside the pause leaves no draft', async () => {
  await mount('f');
  await realSettle();
  fake();
  saves.length = 0;
  await type(2, 100);
  clear('f');
  await dom.act(async () => dom.root.render(null));
  await settle();
  assert.deepEqual(saves, []);
});

test('clear then the timer firing leaves no draft', async () => {
  await mount('g');
  await realSettle();
  fake();
  saves.length = 0;
  await type(2, 110);
  clear('g');
  await settle();
  assert.deepEqual(saves, []);
});

test('a change after the clear is a new draft and saves', async () => {
  await mount('h');
  await realSettle();
  fake();
  saves.length = 0;
  await type(1, 120);
  clear('h');
  await type(1, 130);
  await settle();
  assert.deepEqual(saves, [{ key: 'h', value: { n: 130 } }]);
});

test('FoodLogger abandon(): ✕ within the pause, then reopen, is clean', async () => {
  await mount('food');
  await realSettle();
  fake();
  saves.length = 0;
  await type(1, 140);
  clear('food'); // abandon() clears photoKey and loggerKey, then onClose() unmounts the sheet
  await dom.act(async () => dom.root.render(null));
  await settle();
  assert.deepEqual(saves, [], 'nothing is written after the clear');
});

// #4463: a save from an editor that is still open is a write to the key, so a closed sheet's late
// discard (which only goes ahead while no later write took the key) stands down. The save an
// editor makes as it closes is not, or a closing Log Food could never discard its own draft.
// The account as Log Food names it for its discard: built from the connection by the one shared
// function, not typed out here, so this test fails if the hook ever spells it another way.
const LOG_FOOD_ACCOUNT = draftAccount({ origin: 'https://example.test', userId: 'u1' });

test('a save from an open editor takes the draft key', async () => {
  real();
  await mount('claim-open');
  await realSettle();
  fake();
  const discardMayGoAhead = claimDraft('claim-open', LOG_FOOD_ACCOUNT);
  await type(2, 200);
  await settle();
  assert.equal(discardMayGoAhead(), false);
});

test('the save an editor makes as it closes leaves the key alone', async () => {
  real();
  await mount('claim-close');
  await realSettle();
  fake();
  await type(2, 210);
  const discardMayGoAhead = claimDraft('claim-close', LOG_FOOD_ACCOUNT);
  await dom.act(async () => dom.root.render(null));
  assert.equal(discardMayGoAhead(), true);
});

test('another account on the same phone does not take this account\'s draft key', async () => {
  real();
  await mount('claim-other');
  await realSettle();
  fake();
  const otherAccount = claimDraft('claim-other', draftAccount({ origin: 'https://example.test', userId: 'u2' }));
  const mine = claimDraft('claim-other', LOG_FOOD_ACCOUNT);
  await type(2, 220);
  await settle();
  assert.equal(mine(), false, 'the open editor\'s save is counted for its own account');
  assert.equal(otherAccount(), true, 'and not for anyone else');
});
