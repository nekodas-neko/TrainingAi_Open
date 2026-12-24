// #4832: plain-DOM stand-ins for the UI kit and the Trial providers, with reads a test can set per route and a log of the
// re-reads each screen asks for, so a Trial screen renders for real under react-dom.
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, any>;
export type Read = { data?: unknown; error?: string | null; loading?: boolean };
export const reads = new Map<string, Read>();
export const refreshed: string[] = [];
export const pull = { current: null as null | (() => void) };
export const userId = { current: 'user-1' };
/** A read's key: its route, and the week it is for when it has one. */
export const keyOf = (spec: { path: string; query?: Record<string, string> }) => `${spec.path}${spec.query?.from ? `?${spec.query.from}` : ''}`;

export const AppText = ({ children }: Props) => h('p', null, children);
// A Card that is one TalkBack stop carries its spoken label too, so a test can read what TalkBack would say.
export const Card = ({ children, accessible, accessibilityLabel }: Props) => h('section', accessible ? { 'aria-label': accessibilityLabel, 'data-stop': 'true' } : null, children);
// A Stack that is one TalkBack stop carries its spoken label, so a test can read what TalkBack would say (#4840).
export const Stack = ({ children, accessible, accessibilityLabel }: Props) => h('div', accessible ? { 'aria-label': accessibilityLabel, 'data-stop': 'true' } : null, children);
export const Skeleton = () => h('div', { 'data-ui': 'Skeleton' });
export const TabPanel = ({ children, onRefresh }: Props) => {
  pull.current = onRefresh ?? null;
  return h('div', null, children);
};
export const AppButton = ({ title, onPress, accessibilityLabel }: Props) => h('button', { 'aria-label': accessibilityLabel, onClick: () => onPress?.() }, title);
export const PageLayout = ({ children, title, actions }: Props) => h('main', { 'data-title': title }, actions, children);
export const StatusIndicator = ({ onRetry }: Props) => h('button', { onClick: () => onRetry?.() }, 'Status retry');
export const StateCard = ({ title, message, action, onAction }: Props): ReactNode =>
  h('section', { 'data-ui': 'StateCard' }, h('p', null, title), h('p', null, message), action ? h('button', { onClick: () => onAction?.() }, action) : null);
export const useTheme = () => ({ theme: { spacing: { md: 12, lg: 16 }, sizes: { weekVolumeChart: 100, touchTarget: 48 }, colors: { border: '#000' } } });
export const useWorkoutContext = () => ({ timezone: 'UTC' });
export const useTrialGate = () => 'on';
export const TrialOff = () => h('p', null, 'off');
export function useTrialResource(spec: { path: string; query?: Record<string, string> }) {
  const key = keyOf(spec);
  const read = reads.get(key) ?? {};
  return {
    data: read.data ?? null,
    error: read.error ?? null,
    loading: read.loading ?? false,
    notFound: false,
    refreshing: false,
    refresh: () => void refreshed.push(key),
    resources: { connection: { userId: userId.current } },
  };
}
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
