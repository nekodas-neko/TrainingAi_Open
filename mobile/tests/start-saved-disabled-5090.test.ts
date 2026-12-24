// #5090 review 2: "Start with saved session" is a Start too, so it waits when the screen says wait.
// The REAL StartWorkoutCard.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { here, loadDom } from './fixtures/dom-harness.ts';

const card = here('../../src/features/workouts/components/StartWorkoutCard.tsx');
const stubs = here('./start-saved-stubs-5090.ts');
const dom = await loadDom([
  {
    from: card,
    to: stubs,
    specifiers: ['../../../shared/ui', '../logging/WorkoutJournalProvider', './WorkoutSaveNotice',
      './StaleWorkoutCard', '../../../shared/theme/ThemeProvider'],
  },
]);
const { StartWorkoutCard } = await import(card);
const { asked } = await import(stubs);

test('both buttons take the screen\'s disabled', async () => {
  for (const disabled of [true, false]) {
    asked.clear();
    await dom.act(async () =>
      dom.root.render(dom.h(StartWorkoutCard, {
        key: String(disabled), disabled, programId: 'p1', openWorkout() {},
        session: { id: 's1', exercises: [{}] },
      })));
    assert.deepEqual([...asked], [['Start workout', disabled], ['Start with saved session', disabled]]);
  }
});
