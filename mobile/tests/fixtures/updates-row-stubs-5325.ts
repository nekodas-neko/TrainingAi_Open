// What the REAL HomeBanners imports, standing in (#5325). `world` is what each test sets up.
import { createElement as h, type ReactNode } from 'react';

type Props = Record<string, any> & { children?: ReactNode };
type Read = { data: unknown; loading: boolean; error: string | null };
export const waiting: Read = { data: null, loading: true, error: null };
export const world = {
  home: {} as Record<string, any>,
  reads: {} as Record<string, Read>,
  disk: new Map<string, string>(),
  layout: null as null | ((event: unknown) => void),
  held: null as null | number,
};
export const View = ({ children, style, onLayout }: Props) => {
  if (onLayout) world.layout = onLayout;
  return h('div', { 'data-held': style?.height }, children);
};
const box = ({ children }: Props) => h('div', null, children);
export const [Card, Stack, AppText, Disclosure, Pressable] = Array(5).fill(box);
const nothing = () => null;
export const [AppButton, Icon, IconButton, StatusIndicator, DisclosureIcon, DetectedWalkSheet, GoalRecommendation] =
  Array(7).fill(nothing);
export const useTheme = () => ({ theme: { sizes: {}, spacing: {}, colors: {}, tones: new Proxy({}, { get: () => ({}) }) } });
export const useUndo = () => ({ perform: async () => {} });
export const useReducedMotion = () => true;
export const layoutMotion = () => {};
export const failureNotice = (message: string) => message;
export const reportError = () => {};
export const useHome = () => world.home;
export const useHealthClock = () => ({ store: null, today: '2026-03-25', timezone: 'UTC' });
export const useHealthSelector = () => false;
export const useWorkoutResources = () => null;
export const useWorkoutResource = (spec: { path: string }) => ({ ...(world.reads[spec.path] ?? waiting), refresh() {} });
export const profileSpec = { path: 'profile' };
export const readinessSpec = () => ({ path: 'readiness' });
export const digestSpec = () => ({ path: 'digest' });
export const walkCandidatesSpec = () => ({ path: 'walks' });
export const offeredToday = () => [];
export const visibleWalks = () => [];
export const recordedSpans = () => [];
export const useActivitySelector = (select: (state: unknown) => unknown) => select({ rows: [], session: null });
export const useLocalStorage = () => ({
  device: () => ({
    get: async (key: string) => world.disk.get(key) ?? null,
    set: async (key: string, value: string) => void world.disk.set(key, value),
    remove: async (key: string) => void world.disk.delete(key),
  }),
});
