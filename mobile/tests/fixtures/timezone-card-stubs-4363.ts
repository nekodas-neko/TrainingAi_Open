// Stand-ins for the timezone card's neighbours (#4363). The Home store is the real one.
import { createElement as h, useSyncExternalStore, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const AppText = ({ children }: P) => h('p', null, children);
export const Card = ({ children }: P) => h('section', null, children);
export const Stack = ({ children }: P) => h('div', null, children);
export const AppButton = ({ title, onPress, disabled }: P) =>
  h('button', { onClick: onPress as () => void, disabled: disabled as boolean }, title as string);
export const AppState = { addEventListener: () => ({ remove() {} }) };

export const world = {
  phone: 'Europe/London',
  profile: 'Australia/Brisbane' as string | null,
  workouts: [] as { status: string }[],
  activity: null as { mode: string } | null,
  writes: [] as unknown[],
  offline: false,
  retries: 0,
  retryFails: false,
  reported: [] as unknown[],
  store: null as any,
};
export const deviceTimezone = () => world.phone;
export const useAccountContext = () => ({
  state: { profile: world.profile ? { timezone: world.profile } : null },
  retry: async () => {
    world.retries++;
    if (world.retryFails) throw new TypeError('offline');
  },
});
export const useActivitySelector = (select: (state: unknown) => unknown) => select({ session: world.activity });
export const useWorkoutJournal = () => ({ data: { workouts: world.workouts } });
export const useWorkoutResources = () => ({
  write: async (method: string, path: string, body: unknown) => {
    if (world.offline) throw new TypeError('offline');
    world.writes.push([method, path, body]);
  },
});
export const useHome = (select: (home: unknown) => any) => {
  const state = useSyncExternalStore<object>(world.store.subscribe, world.store.getSnapshot);
  return select({ ...state, store: world.store });
};
export const reportError = (error: unknown) => void world.reported.push(error);
export const failureNotice = (message: string) => message;
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
