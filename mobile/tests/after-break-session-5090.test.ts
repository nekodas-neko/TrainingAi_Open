// #5090: "Lighter session" on Home is the pre-workout Deload choice, so the session screen's own read
// of the deload is asked for as soon as it opens.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

const hook = here('../../src/features/workouts/data/useSessionPreparation.ts');
const stubs = here('./session-prep-stubs.ts');
const dom = await loadDom([
  { from: hook, specifiers: ['./WorkoutDataProvider', './useWorkoutAction'], to: stubs },
]);
const { useSessionPreparation } = await import(hook);
const { asked } = await import(stubs);

const deloadAsked = async (choice?: 'lighter' | 'full', isBaseline = false) => {
  asked.length = 0;
  function Probe() {
    useSessionPreparation(
      { id: 'session-one', name: 'Made-up session', exercises: [], isBaseline } as never,
      'program-one', true, false, { choice, sick: false, protectedMuscles: [] },
    );
    return null;
  }
  await dom.act(async () => dom.root.render(dom.h(Probe, {})));
  return asked.some((a: { query?: Record<string, string>; enabled: boolean }) => a.query?.aiDeload === '1' && a.enabled);
};

test('a lighter choice starts the screen on Deload; otherwise the deload read waits', async () => {
  assert.equal(await deloadAsked(), false);
  assert.equal(await deloadAsked('full'), false);
  assert.equal(await deloadAsked('lighter'), true);
  assert.equal(await deloadAsked('lighter', true), false, 'a baseline has no lighter version');
});
