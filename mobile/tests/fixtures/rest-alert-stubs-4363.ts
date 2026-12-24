// Stand-ins for the alert line's neighbours (#4363).
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const AppText = ({ children }: P) => h('p', null, children);
export const Card = ({ children }: P) => h('section', null, children);
export const Stack = ({ children }: P) => h('div', null, children);
export const AppButton = ({ title, onPress }: P) => h('button', { onClick: onPress as () => void }, title as string);
export const AppState = { addEventListener: () => ({ remove() {} }) };

export const world = {
  disk: new Map<string, string>(),
  allowed: false,
  askable: true,
  /** What Android's prompt answers; `never` leaves it open, as a kill during it would. */
  prompt: 'allow' as 'allow' | 'refuse' | 'never',
  asked: 0,
};
const device = {
  get: async (key: string) => world.disk.get(key) ?? null,
  set: async (key: string, value: string) => void world.disk.set(key, value),
};
const storage = { device: () => device };
export const useLocalStorage = () => storage;
export const alertPermission = async (request = false) => {
  assert(!request);
  return world.allowed;
};
export const alertPermissionAskable = async () => world.askable;
export const reportError = () => {};
export const usePlatformIntegrations = () => ({
  enableAlerts: () => {
    world.asked++;
    if (world.prompt === 'never') return new Promise<void>(() => {});
    return world.prompt === 'allow' ? Promise.resolve() : Promise.reject(new Error('refused'));
  },
});
function assert(ok: boolean) {
  if (!ok) throw new Error('The line reads the permission without asking for it.');
}
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
