// #4833: plain-DOM stand-ins for the UI kit, the theme and the trial providers, so the three group-D Trial screens render
// under react-dom. The reads are driven by `control`: a read per route path, and a record of what was asked.
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, any>;
type Read = { data: unknown; loading?: boolean; error?: string | null };
export const control: {
  gate: 'on' | 'off' | 'loading' | 'failed';
  /** How often a screen asked for the Trial switches again. */
  switchRetries: number;
  catalog: unknown;
  reads: Record<string, Read>;
  asked: { path: string; query?: Record<string, string>; gate: string }[];
  refreshed: number;
  shared: string[];
  copied: string[];
  userId: string;
  localIds: Record<string, string>;
} = { gate: 'on', catalog: null, reads: {}, asked: [], refreshed: 0, switchRetries: 0, shared: [], copied: [], userId: 'acct-a', localIds: {} };
export const reset = () => {
  control.gate = 'on';
  control.catalog = null;
  control.reads = {};
  control.asked = [];
  control.refreshed = 0;
  control.switchRetries = 0;
  control.shared = [];
  control.copied = [];
  control.userId = 'acct-a';
  control.localIds = {};
};

export const AppText = ({ children, accessibilityRole }: Props) => h('p', { role: accessibilityRole }, children);
export const Card = ({ children, accessibilityLabel }: Props) => h('section', { 'aria-label': accessibilityLabel }, children);
export const Stack = ({ children, accessible, accessibilityLabel }: Props) => h('div', accessible ? { 'aria-label': accessibilityLabel, 'data-accessible': 'true' } : null, children);
export const SegmentedControl = ({ options, onChange }: Props) => h('div', null, ...options.map((o: Props) => h('button', { key: o.value, 'data-tab': true, onClick: () => onChange(o.value) }, o.label)));
export const Skeleton = () => h('div', { 'data-ui': 'Skeleton' });
export const TabPanel = ({ children }: Props) => h('div', null, children);
export const AppButton = ({ title, onPress, disabled }: Props) => h('button', { disabled, onClick: () => onPress?.() }, title);
export const PageLayout = ({ children, title, actions }: Props) => h('main', { 'data-title': title }, actions, children);
export const StatusIndicator = ({ label }: Props) => h('span', { 'data-status': label });
export const StateCard = ({ title, message, action, onAction, error }: Props): ReactNode =>
  h('section', { 'data-ui': 'StateCard', 'data-error': String(!!error) }, h('p', null, title), h('p', null, message), action ? h('button', { onClick: () => onAction?.() }, action) : null);
export const GroupCard = ({ title, count, lines, label }: Props) =>
  h('section', { 'data-ui': 'GroupCard', 'aria-label': label }, h('p', null, title), h('p', null, count), ...lines.map((line: string) => h('p', { key: line }, line)));
export const ChipPicker = ({ label, value, options, onChange }: Props) =>
  h('div', { 'data-ui': 'ChipPicker', 'aria-label': label }, ...options.map((o: Props) => h('button', { key: String(o.value), 'aria-pressed': String(o.value === value), 'aria-label': o.accessibilityLabel, onClick: () => onChange(o.value) }, o.label)));
export const TrialOff = () => h('p', null, 'off');
export const InlineRetry = ({ message, onRetry, what }: Props) =>
  h('div', null, h('p', null, message), h('button', { 'aria-label': what ? `Retry ${what}` : undefined, onClick: () => onRetry() }, 'Retry'));

export const useAccountContext = () => ({ dataReader: { userId: control.userId } });
export const useTrainingSync = () => ({ store: { resolveProgramId: (id: string) => control.localIds[id] ?? id } });
export const useTheme = () => ({ theme: { spacing: { lg: 16 }, sizes: { weekVolumeChart: 100 }, colors: { border: '#000' } } });
export const useWorkoutContext = () => ({ timezone: 'Australia/Brisbane', catalog: control.catalog });
export const useTrialGate = () => control.gate;
export const useTrialGateWithRetry = () => ({ gate: control.gate, retry: () => void (control.switchRetries += 1) });
export const useTrialResource = (spec: { path: string; query?: Record<string, string> }, gate: string) => {
  control.asked.push({ path: spec.path, query: spec.query, gate });
  // A read with a query is found under `path?key=value` first (#4835), else under its path alone.
  const read = control.reads[spec.query ? `${spec.path}?${new URLSearchParams(spec.query).toString()}` : spec.path] ?? control.reads[spec.path];
  return {
    data: read?.data ?? null,
    loading: read?.loading ?? !read,
    error: read?.error ?? null,
    refreshing: false,
    refresh: () => {
      control.refreshed += 1;
    },
  };
};
