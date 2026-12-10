// #4547. The Start screen's preview reads the full plan and, when the lifter picks a deload, a second view
// for the deload's own rows; both go through sessionPreparationSpec so both are held the same way.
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
const { sessionPreparationSpec } = await import(here('../../src/features/workouts/data/models.ts'));

function Probe() {
  useSessionPreparation({ id: 'session-one', name: 'Made-up session', exercises: [] } as never, 'program-one', false);
  return null;
}

test('the hook reads the full plan and the deload plan as two views of the same spec', async () => {
  asked.length = 0;
  await dom.act(async () => dom.root.render(dom.h(Probe, {})));
  const prep = asked.filter((a: { path: string }) => a.path === '/api/workout-data');
  const full = prep.find((a: { query?: Record<string, string> }) => !a.query?.aiDeload);
  const deload = prep.find((a: { query?: Record<string, string> }) => a.query?.aiDeload === '1');
  assert.deepEqual(full?.query, sessionPreparationSpec('session-one').query);
  assert.deepEqual(deload?.query, sessionPreparationSpec('session-one', true).query);
  assert.equal(full?.enabled, true);
  assert.equal(deload?.enabled, false, 'the deload read waits for the lifter to choose it');
});
