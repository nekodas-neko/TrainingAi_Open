// The real ActivityEditor and TextField drawn in a DOM, with the helpers the save-refusal tests
// (#4960) use to type into a field and read what is under it.
import { here, loadDom } from './dom-harness.ts';

const editor = here('../../src/features/activities/components/ActivityEditor.tsx');
const distanceField = here('../../src/features/activities/components/ActivityDistanceField.tsx');
const textField = here('../../src/shared/ui/TextField.tsx');
const stubs = here('./activity-save-stubs.ts');
const fieldStubs = here('./textfield-stubs.ts');
const activityScreen = here('../../src/features/activities/screens/ActivityScreen.tsx');
const screenStubs = here('./activity-screen-stubs.ts');
export const dom = await loadDom([
  {
    from: editor,
    to: stubs,
    specifiers: [
      '../../../shared/ui',
      '../data/ActivityProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../../workouts/data/useWorkoutAction',
      '../../workouts/data/useWorkoutDraft',
      '../../health/data/models',
    ],
  },
  {
    from: activityScreen,
    to: screenStubs,
    specifiers: [
      '../../../shared/ui',
      '../../health/data/models',
      '../data/models',
      '../components/ActivityCompleteCards',
      '../../../integrations/device-health/readSteps',
      './GuidedActivityScreen',
      '../components/ElapsedClock',
      '../data/ActivityProvider',
      '../../health/data/HealthDataProvider',
      '../../workouts/data/WorkoutDataProvider',
      '../../platform/useTrainingKeepAwake',
      '../../devices/strap/StrapProvider',
      '../../devices/strap/labels',
      '../components/ActivityPreStart',
      '../components/LiveStrapBpm',
      '../data/useRouteRecording',
      '../components/RouteMap',
    ],
  },
  { from: distanceField, to: stubs, specifiers: ['../../../shared/ui'] },
  { from: textField, to: stubs, specifiers: ['./AppText'] },
  {
    from: textField,
    to: fieldStubs,
    specifiers: ['./Icon', './Stack', '../theme/ThemeProvider', '../theme/text-scale', '../theme/fonts'],
  },
]);

const doc = () => (globalThis as unknown as { document: Document }).document;
export const text = () => doc().getElementById('root')!.textContent ?? '';
export const headerText = () => doc().querySelector('[data-ui=status]')?.textContent ?? '';
export const input = (label: string) =>
  doc().querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
export async function type(label: string, value: string) {
  const field = input(label);
  const window = (globalThis as unknown as { window: any }).window;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  await dom.act(async () => {
    field.focus();
    setter.call(field, value);
    field.dispatchEvent(new window.Event('input', { bubbles: true }));
  });
}
/** The announced error line under a field, or '' when it has none. */
export const errorUnder = (label: string) =>
  input(label).closest('[data-ui=Stack]')?.querySelector('[aria-live=polite]')?.textContent ?? '';

export const { sim } = await import('./activity-save-stubs.ts');
const { ActivityEditor } = await import(editor);
let drawn = 0;
export async function openEditor(log: Record<string, unknown>) {
  sim.saved.length = 0;
  sim.closed = 0;
  await dom.act(async () =>
    dom.root.render(dom.h(ActivityEditor, { key: ++drawn, log, onClose: () => void sim.closed++ })),
  );
}

export const { screen } = await import('./activity-screen-stubs.ts');
export async function openScreen() {
  const { ActivityScreen } = await import(activityScreen);
  await dom.act(async () =>
    dom.root.render(dom.h(ActivityScreen, { key: ++drawn, onBack() {}, onSaved() {} })),
  );
}
