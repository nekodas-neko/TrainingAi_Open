// Stand-ins for what GuidedActivityScreen imports (#4341): the shared UI as plain elements, and the
// activity store as a small object a test drives. The screen's own clock, effects and arithmetic run
// for real.
import { mock } from 'node:test';
import { createElement as h, useSyncExternalStore, type ReactNode } from 'react';

type Props = Record<string, unknown> & { children?: ReactNode };
const box = (tag: string, name: string) => ({ children, ...rest }: Props) =>
  h(tag, { 'data-ui': name, ...(rest.value !== undefined ? { 'data-value': String(rest.value) } : {}) }, children);

export const Stack = box('div', 'Stack');
export const Grid = box('div', 'Grid');
export const Card = box('section', 'Card');
export const AppText = box('span', 'AppText');
export const StatusIndicator = box('i', 'StatusIndicator');
// A live sheet: its title and body show while it is open, as the real one's do.
export const Sheet = ({ visible, title, children }: Props) =>
  visible ? h('aside', { 'data-ui': 'Sheet', 'data-title': title as string }, children) : null;
export const TextField = () => null;
export const MetricTile = ({ label, value }: Props) =>
  h('div', { 'data-ui': 'MetricTile' }, `${label}: ${value}`);
export const AppButton = ({ title, onPress }: Props) =>
  h('button', { 'data-ui': 'AppButton', onClick: onPress as () => void }, title as string);
export const TimerRing = ({ value, caption }: Props) =>
  h('div', { 'data-ui': 'TimerRing' }, `${String(value)} ${String(caption)}`);
export const renders = { page: 0 };
export const PageLayout = ({ title, children, footer }: Props) => (
  renders.page++,
  h('main', { 'data-title': title as string }, children as ReactNode, footer as ReactNode)
);
export const useTheme = () => ({
  theme: { spacing: { lg: 16 }, colors: {}, status: {}, radii: {} },
});
export const attemptWrite = async (write: () => Promise<unknown>) => {
  await write();
  return null;
};
export const saveGuidedChange = async () => {};
export const LiveStrapBpm = () => null;
export const WalkPacingCard = () => null;
export const useRouteRecording = () => ({ notice: null });
// A new body object on every call, as the real provider builds one on every render.
export const bodyFigures = { weightKg: 80 as number | null };
export const useHealthData = () => ({
  today: '2026-03-02',
  timezone: 'Australia/Brisbane',
  body: { today: null, latestWeightKg: bodyFigures.weightKg, latestWeightDate: '2026-03-01' },
});
export const savedProfiles: unknown[] = [];
export const useWorkoutResource = () => ({ data: undefined });
export const useWorkoutAction = () => ({
  busy: false,
  error: null,
  run: async (work: () => Promise<unknown>) => {
    await work();
    return true;
  },
});

type Session = Record<string, unknown> | null;
export const sim: {
  session: Session;
  listeners: Set<() => void>;
  calls: { name: string; at: number }[];
  total: number;
  /** How long `begin` takes, so the test's start lands after the tick that began it. */
  beginMs: number;
} = { session: null, listeners: new Set(), calls: [], total: 0, beginMs: 0 };
export const setSession = (next: Session) => {
  sim.session = next;
  sim.listeners.forEach((fn) => fn());
};
const store = {
  pace: null,
  lastUsableMs: null,
  sync: async () => {},
  begin: async () => {
    if (sim.beginMs) mock.timers.tick(sim.beginMs);
    sim.calls.push({ name: 'begin', at: Date.now() });
    const s = sim.session as Record<string, unknown>;
    setSession({ ...s, mode: 'active', startMs: Date.now() });
  },
  saveWalk: async () => {
    const s = sim.session as { startMs: number; endMs: number };
    sim.calls.push({ name: 'saveWalk:' + (s.endMs - s.startMs), at: Date.now() });
  },
  saveFitness: async (_timezone: string, profile: unknown) => void savedProfiles.push(profile),
  discard: async () => {},
  finishGuided: async () => {
    sim.calls.push({ name: 'finishGuided', at: Date.now() });
    const s = sim.session as { mode: string; startMs: number };
    if (s.mode !== 'active') return;
    setSession({ ...s, mode: 'done', endMs: Math.min(Date.now(), s.startMs + sim.total * 1000) });
  },
};
export function useActivities() {
  const session = useSyncExternalStore(
    (fn) => {
      sim.listeners.add(fn);
      return () => void sim.listeners.delete(fn);
    },
    () => sim.session,
  );
  return { session, store, route: [], syncing: false, error: null };
}
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
