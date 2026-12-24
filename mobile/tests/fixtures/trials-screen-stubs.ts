// #4824 review round 2: plain-DOM stand-ins for the UI kit, the theme and the trial providers, so a Trial screen
// renders under react-dom while its stored-value hooks and storage stay real.
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, any>;
export * from './trials-stored-stubs.ts';

export const AppText = ({ children, accessibilityRole }: Props) => h('p', { role: accessibilityRole === 'alert' ? 'alert' : undefined }, children);
export const Card = ({ children, accessible, accessibilityLabel }: Props) => h('section', { 'data-accessible': accessible ? 'true' : undefined, 'aria-label': accessibilityLabel }, children);
export const Stack = ({ children, accessible, accessibilityLabel }: Props) => h('div', { 'data-accessible': accessible ? 'true' : undefined, 'aria-label': accessibilityLabel }, children);
export const Skeleton = () => h('div', { 'data-ui': 'Skeleton' });
export const TabPanel = ({ children }: Props) => h('div', null, children);
export const AppButton = ({ title, onPress, disabled, accessibilityLabel }: Props) => h('button', { disabled, 'aria-label': accessibilityLabel, onClick: () => onPress?.() }, title);
export const PageLayout = ({ children, title }: Props) => h('main', { 'data-title': title }, children);
export const StatusIndicator = () => null;
export const Sheet = ({ visible, title, children }: Props) => (visible ? h('div', { 'data-ui': 'Sheet', 'data-title': title }, children) : null);
export const ConfirmationCard = ({ message, confirmLabel, cancelLabel, onConfirm, onCancel }: Props) =>
  h('div', { 'data-ui': 'Confirm' }, h('p', null, message), h('button', { onClick: () => onConfirm() }, confirmLabel), h('button', { onClick: () => onCancel() }, cancelLabel));
export const ChipPicker = () => null;
export const MetricTile = ({ label, value }: Props) => h('p', null, `${label} ${value}`);
export const BarChart = () => null;
export const TimeField = () => null;
export const StateCard = ({ title, message, action, onAction }: Props): ReactNode =>
  h('section', { 'data-ui': 'StateCard' }, h('p', null, title), h('p', null, message), action ? h('button', { onClick: () => onAction?.() }, action) : null);

export const useTheme = () => ({ theme: { spacing: { lg: 16 }, sizes: { weekVolumeChart: 100 }, colors: { border: '#000', brand: '#0f0' } } });
export const useWorkoutContext = () => ({ timezone: 'UTC' });
export const useTrialGate = () => 'on';
export const useTrialGateWithRetry = () => ({ gate: 'on', retry: () => {} });
export const useTrialResource = () => ({ data: null, loading: true, error: null, refreshing: false, refresh: () => {} });
export const usePlatformIntegrations = () => ({ enableAlerts: async () => {} });
export const TrialOff = () => h('p', null, 'off');
export const ComparisonLines = () => null;
export const ExperimentConfirm = () => null;
export const SaveFailedNote = () => null;
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
