// Friends' numbers for tonight's lifts (#4829 item 2): plain-DOM stand-ins for the UI kit and the trial providers so
// the screen renders under react-dom. The reads are answered from `control`, keyed by request path.
import { createElement as h, useState, type ReactNode } from 'react';

type Props = Record<string, any>;
export type Answer = { data?: unknown; error?: boolean; notFound?: boolean };
export const control = {
  answers: {} as Record<string, Answer>,
  requested: [] as string[],
  refreshed: [] as string[],
  /** Called on a refresh so a test can make a failing read recover. */
  onRefresh: (_path: string) => {},
  gate: 'on' as 'on' | 'off',
};

export const AppText = ({ children, accessibilityRole }: Props) => h('p', { role: accessibilityRole }, children);
export const Card = ({ children }: Props) => h('section', null, children);
export const Stack = ({ children, accessible, accessibilityLabel }: Props) =>
  h('div', accessible ? { 'aria-label': accessibilityLabel, 'data-accessible': 'true' } : null, children);
export const Skeleton = () => h('div', { 'data-ui': 'Skeleton' });
export const TabPanel = ({ children }: Props) => h('div', null, children);
export const AppButton = ({ title, onPress }: Props) => h('button', { onClick: () => onPress?.() }, title);
export const PageLayout = ({ children, title, actions }: Props) => h('main', { 'data-title': title }, actions, children);
export const StatusIndicator = ({ label }: { label?: string }) => h('span', { 'data-status': label });
export const StateCard = ({ title, message, action, onAction }: Props): ReactNode =>
  h('section', { 'data-ui': 'StateCard' }, h('p', null, title), h('p', null, message), action ? h('button', { onClick: () => onAction?.() }, action) : null);
export const TrialOff = () => h('p', null, 'off');
export const useTheme = () => ({
  theme: { spacing: { lg: 16, md: 12 }, sizes: { weekVolumeChart: 100, touchTarget: 48 }, colors: { border: '#000' } },
});
export const useWorkoutContext = () => ({ timezone: 'UTC' });
export const useTrialGate = () => control.gate;
/** The screen drops each friend's held answer on leaving; these tests stub the data hook, so there is nothing to drop. */
export const useWorkoutResources = () => null;
export const useTrainingSync = () => ({ store: null });
export const useWeightUnitsByName = () => () => 'kg' as const;
export function useTrialResource(spec: { path: string }) {
  const [, tick] = useState(0);
  if (control.gate === 'on') control.requested.push(spec.path);
  const answer = control.gate === 'on' ? control.answers[spec.path] : undefined;
  return {
    data: answer?.error || answer?.notFound ? null : (answer?.data ?? null),
    loading: !answer,
    error: answer?.error ? new Error('down') : null,
    notFound: !!answer?.notFound,
    refreshing: false,
    refresh: () => {
      control.refreshed.push(spec.path);
      control.onRefresh(spec.path);
      tick((n) => n + 1);
    },
  };
}

// The specs the screen asks for, as bare paths (the real models pull in native modules).
export const friendsSpec = { path: '/api/friends' };
export const recordsSpec = { path: '/api/personal-records' };
export const librarySpec = { path: '/api/exercise-library' };
