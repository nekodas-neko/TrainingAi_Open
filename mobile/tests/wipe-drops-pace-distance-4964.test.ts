import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { noteAccountWipe } from '../src/core/account-caches.ts';
import { changes } from './fixtures/pace-planner-stubs-4964.ts';
import { here, loadDom } from './fixtures/dom-harness.ts';

// #4964: the pace planner keeps the distance 600 ms after the last change; a wipe inside that wait drops it.
const screen = here('../../src/features/trials/screens/PacePlannerTrialScreen.tsx');
const dom = await loadDom([
  {
    from: screen,
    to: here('./pace-planner-stubs-4964.ts'),
    specifiers: [
      '../components/SaveFailedNote',
      '../components/StoredFailedCard',
      '../../../shared/ui',
      '../../../shared/theme/ThemeProvider',
      '../../workouts/WorkoutProvider',
      '../components/TrialOff',
      '../data/race-trial',
      '../data/useTrials',
      '../data/useTrialResource',
      '../data/useTrialStored',
      '../components/InlineRetry',
    ],
  },
]);
const { PacePlannerTrialScreen } = await import(screen);
const win = (globalThis as any).window;
const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
const type = (label: string, text: string) =>
  dom.act(async () => {
    const input = (globalThis as any).document.querySelector(`input[aria-label="${label}"]`);
    setter.call(input, text);
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
after(() => dom.act(async () => dom.root.render(null)));

test('a distance waiting when the account is wiped is not kept; one typed afterwards is', async () => {
  await dom.act(async () => dom.root.render(dom.h(PacePlannerTrialScreen, { onBack() {} })));
  await type('Goal time', '52:00');
  await type('Distance (km)', '10');
  noteAccountWipe();
  // A redraw restarts the timer; it must not take the new count as its own.
  await dom.act(async () => dom.root.render(dom.h(PacePlannerTrialScreen, { onBack() {} })));
  await dom.act(() => dom.wait(800));
  assert.deepEqual(changes, []);
  await type('Distance (km)', '5');
  await dom.act(() => dom.wait(800));
  assert.deepEqual(changes, [{ distanceKm: 5 }]);
});
