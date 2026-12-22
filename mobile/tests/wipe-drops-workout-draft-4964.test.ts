import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { noteAccountWipe } from '../src/core/account-caches.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4964: a draft still inside its 400 ms wait when an admin reset wipes the account is not saved on
// the way out; one typed before an ordinary sign-out is.
const hook = here('../../src/features/workouts/data/useWorkoutDraft.ts');
const dom = await loadDom([
  { from: hook, to: here('./workout-draft-stubs.ts'), specifiers: ['./WorkoutDataProvider', '../../../core/reporting/index.ts'] },
]);
const { useWorkoutDraft } = await import(hook);
const { state } = await import('./fixtures/workout-draft-stubs.ts');
const saves: { key: string; value: unknown }[] = [];
state.resources = {
  draftClearCount: () => 0,
  connection: { origin: 'https://example.test', userId: 'u1' },
  draft: async () => null,
  saveDraft: async (key: string, value: unknown) => void saves.push({ key, value }),
};
let setValue: (v: { n: number }) => void = () => {};
function Probe() {
  setValue = useWorkoutDraft('k', { parse: (v: unknown) => v }, { n: 0 }).setValue;
  return null;
}
const mount = async () => {
  await dom.act(async () => dom.root.render(dom.h(Probe, {})));
  await dom.act(async () => dom.wait(10));
};
const unmount = () => dom.act(async () => dom.root.render(null));
after(unmount);

test('closing after a wipe does not save the waiting draft', async () => {
  await mount();
  saves.length = 0;
  await dom.act(async () => setValue({ n: 7 }));
  noteAccountWipe();
  await unmount();
  assert.deepEqual(saves, []);
});

test('closing without a wipe saves the waiting draft', async () => {
  await mount();
  saves.length = 0;
  await dom.act(async () => setValue({ n: 8 }));
  await unmount();
  assert.deepEqual(saves, [{ key: 'k', value: { n: 8 } }]);
});
