// Stand-ins for what Home's recommendation card imports, so the REAL card, the real break hooks and
// a real HomeStore run under jsdom (#5090). `world` is what each test sets up.
import { createElement as h, useSyncExternalStore, type ReactNode } from 'react';
import type { HomeStore } from '../../src/features/home/data/HomeStore.ts';

type Props = Record<string, any> & { children?: ReactNode };
export const world = {
  today: '2026-03-25',
  store: null as unknown as HomeStore,
  resources: {} as Record<string, unknown>,
  catalog: null as any,
  workouts: [] as unknown[],
};

export const View = ({ children }: Props) => h('div', null, children);
export const Stack = View;
export const Card = View;
export const AppText = ({ children }: Props) => h('p', null, children);
export const AppButton = ({ title, onPress }: Props) => h('button', { onClick: onPress }, title);
export const SwipeReveal = View;
export const Pressable = View;
export const ExpanderRow = () => null;
export const Icon = () => null;
export const Skeleton = () => null;
export const StatusIndicator = () => null;
export const EnergyBattery = () => null;
export const ENERGY_LEVELS = {};
export const DeloadStrip = () => null;
export const SessionGlyph = () => null;
export const ChangeTodayButton = () => null;
export const accentHeadingColor = () => '#000';
const proxy: any = new Proxy({}, { get: () => new Proxy({}, { get: () => 8 }) });
export const useTheme = () => ({ theme: proxy });
export const failureNotice = (message: string) => message;

export const useHealthClock = () => ({ today: world.today, timezone: 'Australia/Brisbane' });
export const useWorkoutContext = () => ({ catalog: world.catalog, status: 'ready', notice: null });
export const useWorkoutResource = (spec: { path: string; query?: { month?: string } }) => ({
  data: world.resources[spec.query?.month ? `${spec.path}:${spec.query.month}` : spec.path] ?? null,
  error: null,
  refresh() {},
  // Answered now: the made-up today.
  resources: { readAt: () => Date.parse(`${world.today}T02:00:00Z`) },
});
export const usePassiveResource = useWorkoutResource;
export const useJournalSelector = (select: (state: unknown) => unknown) =>
  select({ data: { workouts: world.workouts } });
export function useHome() {
  const state = useSyncExternalStore(world.store.subscribe, world.store.getSnapshot);
  return { ...state, store: world.store, mood: state.moods[world.today], preferences: {} };
}
