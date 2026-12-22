// What the manual ActivityScreen imports, for the save-refusal tests (#4960): the shared UI as plain
// elements around the real TextField, and a real ActivityStore behind `useActivities`.
import { createElement as h, useSyncExternalStore, type ReactNode } from 'react';
import type { ActivityStore } from '../../src/features/activities/data/ActivityStore.ts';

export { TextField } from '../../src/shared/ui/TextField.tsx';
export { AppText, StatusIndicator, AppButton } from './activity-save-stubs.ts';

type Props = Record<string, unknown> & { children?: ReactNode };
const box = ({ children }: Props) => h('div', null, children);
export const Card = box;
export const Grid = box;
export const Stack = box;
export const MetricTile = () => null;
export const ConfirmationCard = () => null;
export const Sheet = () => null;
export const PageLayout = ({ actions, children, footer }: Props) =>
  h('main', null, actions as ReactNode, children, footer as ReactNode);

export const screen: {
  store: ActivityStore | null;
  /** Fixes of a recorded route; empty for a session without one. */
  route: { lat: number; lng: number; t: number }[];
  heightCm: number;
  /** The steps the done screen last led with (StepsCard's `cards.steps`), for #4970. */
  stepsShown: { value: string; source: string } | null | undefined;
} = { store: null, route: [], heightCm: 175, stepsShown: undefined };
export function useActivities() {
  const state = useSyncExternalStore(screen.store!.subscribe, screen.store!.getSnapshot);
  return { ...state, route: screen.route, store: screen.store, error: null };
}
export const useHealthData = () => ({ timezone: 'Australia/Brisbane', today: '2026-03-02', body: null });
export const useWorkoutResource = () => ({ data: { user: { heightCm: screen.heightCm } } });
export const usePassiveResource = () => ({ data: undefined });
export const hrProfileSpec = {};
export const profileSpec = {};
export const runningPlanSpec = () => ({});
export const ActivityHeader = () => null;
export const HeartRateCard = () => null;
export const StepRateCard = () => null;
export const StepsCard = ({ cards }: { cards: { steps: { value: string; source: string } | null } }) => {
  screen.stepsShown = cards.steps;
  return null;
};
export const readDeviceStepsBetween = async () => null;
export const GuidedActivityScreen = () => null;
export const ElapsedClock = () => null;
export const ActivityPreStart = () => null;
export const LiveStrapBpm = () => null;
export const RouteMap = () => null;
export const useTrainingKeepAwake = () => {};
export const useStrap = () => ({ state: {} });
export const noStrapHint = () => null;
export const useRouteRecording = () => ({ eligible: false, notice: null, splits: [] });
