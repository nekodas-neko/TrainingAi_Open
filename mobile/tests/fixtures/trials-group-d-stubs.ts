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
  /** The routes asked to read again. */
  retried: string[];
  shared: string[];
  copied: string[];
  userId: string;
  /** The pull to refresh of the screen on show. */
  pull: null | (() => void);
  /** Programs saved to the phone, and what a save answers. */
  saved: any[];
  save: (program: any) => Promise<void>;
  localIds: Record<string, string>;
  /** When each route's held answer was read, and how many program changes wait to upload. */
  readAt: Record<string, number>;
  pending: number;
  /** The waiting program changes themselves, when a test needs them told apart. */
  changes?: unknown[];
} = { gate: 'on', catalog: null, reads: {}, asked: [], refreshed: 0, retried: [], switchRetries: 0, shared: [], copied: [], userId: 'acct-a', localIds: {}, pull: null, saved: [], save: async () => {}, readAt: {}, pending: 0 };
export const reset = () => {
  control.gate = 'on';
  control.catalog = null;
  control.reads = {};
  control.asked = [];
  control.refreshed = 0;
  control.retried = [];
  control.switchRetries = 0;
  control.shared = [];
  control.copied = [];
  control.userId = 'acct-a';
  control.localIds = {};
  control.pull = null;
  control.saved = [];
  control.save = async () => {};
  control.readAt = {};
  control.pending = 0;
  control.changes = undefined;
};

export const AppText = ({ children, accessibilityRole }: Props) => h('p', { role: accessibilityRole }, children);
export const Card = ({ children, accessibilityLabel }: Props) => h('section', { 'aria-label': accessibilityLabel }, children);
export const Stack = ({ children, accessible, accessibilityLabel }: Props) => h('div', accessible ? { 'aria-label': accessibilityLabel, 'data-accessible': 'true' } : null, children);
export const SegmentedControl = ({ options, onChange }: Props) => h('div', null, ...options.map((o: Props) => h('button', { key: o.value, 'data-tab': true, onClick: () => onChange(o.value) }, o.label)));
export const Skeleton = () => h('div', { 'data-ui': 'Skeleton' });
export const TabPanel = ({ children, onRefresh }: Props) => {
  control.pull = onRefresh ?? null;
  return h('div', null, children);
};
export const Notice = ({ title, message }: Props) => h('p', { role: 'alert' }, `${title}: ${message}`);
export { useWorkoutAction } from '../../src/features/workouts/data/useWorkoutAction.ts';
export const useUndo = () => ({ perform: async (action: { apply: () => Promise<unknown> }) => void (await action.apply()) });
export const AppButton = ({ title, onPress, disabled, accessibilityLabel }: Props) => h('button', { disabled, 'aria-label': accessibilityLabel, onClick: () => onPress?.() }, title);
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
export const useTrainingSync = () => ({ store: { resolveProgramId: (id: string) => control.localIds[id] ?? id, pendingFor: () => control.changes ?? Array.from({ length: control.pending }, () => ({})) } });
export const useTheme = () => ({ theme: { spacing: { md: 12, lg: 16 }, radii: { pill: 99 }, sizes: { weekVolumeChart: 100, touchTarget: 48 }, colors: { border: '#000', brand: '#00f' } } });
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
      control.retried.push(spec.query?.programId ? `${spec.path}?${spec.query.programId}` : spec.path);
    },
    resources: {
      readAt: (spec: { path: string }) => control.readAt[spec.path] ?? null,
      changes: {
        saveProgram: async (program: any) => {
          control.saved.push(program);
          await control.save(program);
        },
      },
    },
  };
};
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
