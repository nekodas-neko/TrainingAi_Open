// #4839: plain-DOM stand-ins for the UI kit and the Trial providers, with reads a test sets per spec, so each Trial
// screen renders its cards for real under react-dom. A Card or Stack that is `accessible` is one TalkBack stop.
import { createElement as h } from 'react';

type Props = Record<string, any>;
export type Read = { data?: unknown; error?: string | null; loading?: boolean };
export const reads = new Map<string, Read>();
export const keyOf = (spec: { path: string; query?: Record<string, unknown> }) => `${spec.path}|${JSON.stringify(spec.query ?? {})}`;
export const experiment = { current: null as unknown };

const group = (tag: string, kind: string) => ({ children, accessible, accessibilityLabel, gap }: Props) =>
  h(tag, { 'data-kind': kind, 'data-accessible': accessible ? 'true' : undefined, 'data-gap': gap, 'aria-label': accessibilityLabel }, children);
export const Card = group('section', 'card');
export const Stack = group('div', 'stack');
export const Grid = group('div', 'grid');
export const AppText = ({ children }: Props) => h('p', null, children);
export const Badge = ({ label }: Props) => h('p', null, label);
export const MetricTile = ({ label, value, caption }: Props) => h('div', { 'data-kind': 'tile', 'data-caption': caption }, h('p', null, label), h('p', null, value));
export const Skeleton = () => h('div', { 'data-ui': 'Skeleton' });
/** What the last drawn tab page was given for pull to refresh. */
export const panel = { onRefresh: null as null | (() => void), refreshing: false };
export const TabPanel = ({ children, onRefresh, refreshing }: Props) => {
  panel.onRefresh = onRefresh ?? null;
  panel.refreshing = !!refreshing;
  return h('div', null, children);
};
export const AppButton = ({ title, onPress }: Props) => h('button', { onClick: () => onPress?.() }, title);
export const PageLayout = ({ children, title }: Props) => h('main', { 'data-title': title }, children);
export const StatusIndicator = () => null;
export const ChipPicker = ({ options, onChange }: Props) => h('div', null, (options ?? []).map((o: Props) => h('button', { key: o.value, onClick: () => onChange(o.value) }, o.label)));
export const SegmentedControl = ({ options, onChange }: Props) => h('div', null, (options ?? []).map((o: Props) => h('button', { key: o.value, onClick: () => onChange(o.value) }, o.label)));
export const ListRow = ({ title, subtitle, trailing, accessibilityLabel, expanded, onPress }: Props) =>
  h('button', { 'aria-label': accessibilityLabel, 'aria-expanded': expanded, onClick: () => onPress?.() }, title, subtitle ? h('p', null, subtitle) : null, trailing);
export const ProgressBar = () => null;
export const LineChart = () => null;
export const StateCard = ({ title, message, action, onAction }: Props) =>
  h('section', { 'data-ui': 'StateCard' }, h('p', null, title), h('p', null, message), action ? h('button', { onClick: () => onAction?.() }, action) : null);
export const Sheet = () => null;
export const Disclosure = ({ title }: Props) => h('button', null, title);
export const TextField = ({ label, value, onChangeText }: Props) =>
  h('input', { 'aria-label': label, value, onChange: (e: { target: { value: string } }) => onChangeText?.(e.target.value) });
export const DateField = () => null;
export const SwitchRow = () => null;
export const TimeField = () => null;
/** What a test holds on the phone: saved targets, and the table answered there. */
export const phone = { stored: null as unknown, unread: false, sex: 'male' as 'male' | 'female' | null, changes: [] as unknown[] };
export const useTrialStored = (_key?: string, _read?: unknown, _save?: unknown, empty?: () => unknown) => ({ loaded: !phone.unread, failed: false, saveFailed: false, retry: () => {}, startAgain: undefined, value: (phone.unread ? null : phone.stored) ?? (empty ? empty() : {}), change: (next?: unknown, onSaved?: () => void) => {
  phone.changes.push(next);
  onSaved?.();
} });
export const ConfirmationCard = () => null;

export const useTheme = () => ({ theme: { spacing: { xs: 4, sm: 8, md: 12, lg: 16 }, sizes: { weekVolumeChart: 100, touchTarget: 48 }, colors: { border: '#000', brand: '#0f0' }, radii: { small: 4 } } });
export const workout = { catalog: null as unknown };
export const useWorkoutContext = () => ({ timezone: 'UTC', catalog: workout.catalog });
export const useWeightUnitsByName = () => () => 'kg' as const;
/** The Trial switch as a test sets it; `retries` counts the switches' own retry. */
export const gate = { current: 'on' as 'on' | 'off' | 'failed', retries: 0 };
/** How often a screen asked a read again. */
export const rereads = { count: 0, paths: [] as string[] };
export const useTrialGate = () => gate.current;
export const useTrialGateWithRetry = () => ({ gate: gate.current, retry: () => void (gate.retries += 1) });
/** The switches' state as the screen reads it, and every change it made. */
export const switches = { state: null as Record<string, unknown> | null, changes: [] as [string, Record<string, unknown>][] };
export const useTrials = () => ({ state: switches.state, change: (id: string, patch: Record<string, unknown>) => void switches.changes.push([id, patch]) });
export const WeeklyReminderCard = ({ quiet, onResume }: Props) =>
  quiet ? h('div', null, h('p', null, 'reminder card, paused'), h('button', { onClick: () => onResume?.() }, 'Resume reminder')) : h('p', null, 'reminder card');
/** The phone's journal, as the notes tab reads it for its sessions. */
export const journal = { workouts: [] as unknown[] };
export const useJournalSelector = (select: (state: { data: typeof journal }) => unknown) => select({ data: journal });
/** The account's writes: every one a screen sends, and whether it is refused. */
export const sent = { writes: [] as unknown[][], fail: false, hold: null as Promise<void> | null };
export const useWorkoutResources = () => ({
  dropUnread: () => {},
  write: async (...write: unknown[]) => {
    if (sent.hold) await sent.hold;
    if (sent.fail) throw new Error('offline');
    sent.writes.push(write);
  },
});
export const TrialOff = () => h('p', null, 'off');
export const ComparisonLines = ({ lines }: Props) => h('div', null, (lines ?? []).map((line: Props, i: number) => h('p', { key: i }, `${line.label} ${line.text}`)));
export const ExperimentConfirm = () => null;
export const SaveFailedNote = () => null;
export const StoredFailedCard = () => h('p', null, 'failed');
export const StartAgain = () => null;
export const InlineRetry = ({ message }: Props) => h('p', null, message);
export const useStrengthSex = () => ({ loaded: true, failed: false, sex: phone.sex, answer: () => {}, clear: () => {}, retry: () => {}, startAgain: undefined });
export const useExperiment = () => ({ experiment: experiment.current, readFailed: false, retry: () => {}, startAgain: undefined, saveFailed: false, start: () => {}, end: () => {} });
/** The reads asked for while the gate was open: what a screen actually reads. */
export const asked = new Set<string>();
export function useTrialResource(spec: { path: string; query?: Record<string, unknown> }, gate?: string) {
  if (gate === 'on') asked.add(spec.path);
  const read = reads.get(keyOf(spec)) ?? {};
  return { data: read.data ?? null, error: read.error ?? null, loading: read.loading ?? false, notFound: false, refreshing: false, refresh: () => {
    rereads.count += 1;
    rereads.paths.push(spec.path);
  }, resources: { connection: { userId: 'user-1' } } };
}
export const Avatar = () => null;
export const Icon = () => null;
/** Program ids made on the phone, and the server id each has since been given. */
export const sync = { localIds: {} as Record<string, string> };
export const useTrainingSync = () => ({ store: { resolveProgramId: (id: string) => sync.localIds[id] ?? id } });
export const SinceSection = () => null;
export const useTrialLinks = () => null;
export const TouchSurface = ({ children, onPress, accessibilityLabel }: Props) => h('button', { 'aria-label': accessibilityLabel, onClick: () => onPress?.() }, children);
const connection = { userId: 'user-1', origin: 'https://x.test' };
export const useAccountContext = () => ({ dataReader: connection });
const scoped = { get: async () => null, set: async () => {} };
const storage = { account: () => scoped };
export const useLocalStorage = () => storage;
export const useTrialSurfaceGate = () => 'on';
export const useTrialGateQuiet = () => 'on';
export const BarChart = ({ label, bars }: Props) =>
  h('div', { 'data-ui': 'BarChart', 'aria-label': label }, (bars ?? []).map((bar: Props, i: number) => h('p', { key: i, 'data-bar': true }, `${bar.accessibleLabel}: ${bar.spokenValue ?? bar.value}`)));
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
