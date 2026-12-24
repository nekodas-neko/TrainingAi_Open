import { createElement as h, type ReactNode } from 'react';
type Props = Record<string, any>;
export const ctl = { gate: 'on' as 'on' | 'off' };
export const AppText = ({ children, accessibilityRole }: Props) => h('p', { role: accessibilityRole }, children);
export const Card = ({ children }: Props) => h('section', null, children);
export const Stack = ({ children, accessible, accessibilityLabel }: Props) =>
  h('div', accessible ? { 'aria-label': accessibilityLabel, 'data-accessible': 'true' } : null, children);
export const Skeleton = () => h('div', { 'data-ui': 'Skeleton' });
export const TabPanel = ({ children, onRefresh }: Props) => h('div', null, onRefresh ? h('button', { onClick: () => onRefresh() }, 'Pull to refresh') : null, children);
export const AppButton = ({ title, onPress }: Props) => h('button', { onClick: () => onPress?.() }, title);
export const PageLayout = ({ children }: Props) => h('main', null, children);
export const StatusIndicator = () => null;
export const StateCard = ({ title, message, action, onAction }: Props): ReactNode =>
  h('section', null, h('p', null, title), h('p', null, message), action ? h('button', { onClick: () => onAction?.() }, action) : null);
export const TrialOff = () => h('p', null, 'off');
export const useTheme = () => ({ theme: { spacing: { lg: 16, md: 12 }, sizes: { weekVolumeChart: 100, touchTarget: 48 }, colors: { border: '#000' } } });
export const useWorkoutContext = () => ({ timezone: 'UTC', invalidate: () => {} });
export const useTrialGate = () => ctl.gate;
export const useTrialGateWithRetry = () => ({ gate: ctl.gate, retry: () => {} });
export const SegmentedControl = ({ options, onChange }: Props) => h('div', null, options.map((o: Props) => h('button', { key: o.value, onClick: () => onChange(o.value) }, o.label)));
export const useWeightUnitsByName = () => () => 'kg' as const;
export const useAccountContext = () => ({ dataReader: null });
export const useLocalStorage = () => ({});
export const randomUUID = () => '00000000-0000-4000-8000-000000000000';
export const onResume = () => ({ remove() {} });
export const useConnectivityProbe = () => {};
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
