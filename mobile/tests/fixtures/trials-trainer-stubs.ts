// #4876: plain-DOM stand-ins for the UI kit and the Trial providers, so the trainer Trials render under react-dom with their stored-value
// hooks over a phone whose storage the test controls (trials-stored-stubs.ts), reads a test sets per route, and a resources object whose
// writes the test answers.
import { createElement as h, useState, type ReactNode } from 'react';

type Props = Record<string, any>;
export * from './trials-stored-stubs.ts';

export type Read = { data?: unknown; error?: string | null; loading?: boolean };
export const reads = new Map<string, Read>();
export const refreshed: string[] = [];
export const loaded: string[] = [];
export const userId = { current: 'user-1' };
export const gateNow = { current: 'on' as 'on' | 'off' | 'failed' };
export const page = { pull: null as null | (() => void), back: null as null | (() => void), switchRetries: 0 };
/** Every read asked for, with the gate it was asked under. */
export const asked: { path: string; gate: string }[] = [];
export const gateQuiet = { current: 'on' as 'on' | 'off' };
/** What a write to the server answers: a test sets it per call. Each call is logged in `writes`. */
export const writes: { path: string; body: unknown }[] = [];
export const answer = { current: (_path: string, _body: unknown): Promise<unknown> => Promise.resolve({ ok: true, assignmentId: 'a-1' }) };
export const recorded: { traineeId: string | null; programId: string }[] = [];

export const AppText = ({ children, accessibilityRole }: Props) => h('p', { role: accessibilityRole === 'alert' ? 'alert' : undefined }, children);
export const Card = ({ children }: Props) => h('section', null, children);
export const Stack = ({ children, accessible, accessibilityLabel }: Props) => h('div', accessible ? { 'aria-label': accessibilityLabel, 'data-stop': 'true' } : null, children);
export const Skeleton = () => h('div', { 'data-ui': 'Skeleton' });
export const TabPanel = ({ children, onRefresh }: Props) => {
  page.pull = onRefresh ?? null;
  return h('div', null, children);
};
export const Pressable = ({ children, onPress, accessibilityLabel, accessibilityState }: Props) =>
  h('button', { 'aria-label': accessibilityLabel, 'aria-expanded': accessibilityState?.expanded, onClick: () => onPress?.() }, children);
export const AppButton = ({ title, onPress, disabled, accessibilityLabel }: Props) => h('button', { disabled, 'aria-label': accessibilityLabel, onClick: () => onPress?.() }, title);
export const PageLayout = ({ children, title, onBack }: Props) => {
  page.back = onBack ?? null;
  return h('main', { 'data-title': title }, children);
};
export const StatusIndicator = () => null;
export const Avatar = () => null;
export const Sheet = ({ visible, children }: Props) => (visible ? h('div', null, children) : null);
export const ConfirmationCard = ({ message, confirmLabel, cancelLabel, onConfirm, onCancel }: Props) =>
  h('div', { 'data-ui': 'Confirm' }, h('p', null, message), h('button', { onClick: () => onConfirm() }, confirmLabel), h('button', { onClick: () => onCancel() }, cancelLabel));
export const StateCard = ({ title, message, action, onAction }: Props): ReactNode =>
  h('section', { 'data-ui': 'StateCard' }, h('p', null, title), h('p', null, message), action ? h('button', { onClick: () => onAction?.() }, action) : null);
export const TextField = ({ label, value, onChangeText }: Props) => h('input', { 'aria-label': label, value, onChange: (e: any) => onChangeText?.(e.target.value) });
export const DateField = ({ label, value, onChange }: Props) => h('input', { 'aria-label': label, 'data-date': 'true', value, onChange: (e: any) => onChange?.(e.target.value) });
export const SwitchRow = ({ label, value, disabled, onValueChange }: Props) =>
  h('button', { 'aria-pressed': value, disabled, onClick: () => onValueChange?.(!value) }, label);
export const InlineRetry = ({ message, onRetry, label = 'Retry' }: Props) => h('div', { role: 'alert' }, h('p', null, message), h('button', { onClick: () => onRetry() }, label));
export const SaveFailedNote = () => h('p', { role: 'alert' }, 'SAVE FAILED');
export const TrialOff = () => h('p', null, 'off');
export const useTheme = () => ({ theme: { spacing: { md: 12, lg: 16, xs: 4 }, sizes: { weekVolumeChart: 100, touchTarget: 48 }, colors: { border: '#000' } } });
export const useWorkoutContext = () => ({ timezone: 'Australia/Sydney' });
export const useTrialGate = () => gateNow.current;
export const useTrialGateQuiet = () => gateQuiet.current;
export const useTrialGateWithRetry = () => ({ gate: gateNow.current, retry: () => void (page.switchRetries += 1) });
export const useUndo = () => ({ perform: async (action: { apply: () => Promise<unknown> }) => void (await action.apply()) });
export const useTrainingSync = () => ({ store: null });
export const useSentRecorder = () => (row: { traineeId: string | null }, _body: unknown, programId: string) => void recorded.push({ traineeId: row.traineeId, programId });

// One object for every read, so a screen that builds a TrainerActions from it keeps it between renders.
const sharedResources = {
  connection: {
    get userId() {
      return userId.current;
    },
  },
  write: (_method: string, path: string, body: unknown) => {
    writes.push({ path, body });
    return answer.current(path, body);
  },
  invalidate: () => undefined,
  state: (spec: { path: string }) => ({ data: reads.get(spec.path)?.data ?? null, error: reads.get(spec.path)?.error ?? null }),
  load: (spec: { path: string }) => {
    loaded.push(spec.path);
    return Promise.resolve(undefined);
  },
};
export function useTrialResource(spec: { path: string }, gate = 'on') {
  asked.push({ path: spec.path, gate });
  const read = reads.get(spec.path) ?? {};
  return {
    data: read.data ?? null,
    error: read.error ?? null,
    loading: read.loading ?? false,
    notFound: false,
    refreshing: false,
    refresh: () => void refreshed.push(spec.path),
    resources: sharedResources,
  };
}
export const Notice = ({ title, message }: Props) => h('p', { role: 'alert' }, `${title}: ${message}`);
// Runs the action the way the app's hook does: one at a time, and a failure becomes its message.
export function useWorkoutAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'failed');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, message: null, run };
}

// The relationships view as the host's resources hold it, for the hook that keeps the trainer's stores to the people still accepted.
const prunedListeners = new Set<() => void>();
let snapshot: { data: unknown } = { data: null };
export const setLoadedRelationships = (data: unknown) => {
  snapshot = { data };
  prunedListeners.forEach((listener) => listener());
};
const listedResources = {
  ...sharedResources,
  connection: sharedResources.connection,
  subscribe: (listener: () => void) => {
    prunedListeners.add(listener);
    return () => void prunedListeners.delete(listener);
  },
  state: () => snapshot,
};
/** A test that needs the real reader (live against cached answers) puts it here. */
export const hostResources: { current: unknown } = { current: null };
export const useWorkoutResources = () => hostResources.current ?? listedResources;
export const IconButton = ({ label, onPress, disabled }: Props) => h('button', { 'aria-label': label, disabled, onClick: () => onPress?.() });
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
