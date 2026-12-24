// Stand-ins for Home's Energy hero and its no-source card (#4363).
import { createElement as h, type ReactNode } from 'react';

type P = Record<string, unknown> & { children?: ReactNode };
export const AppText = ({ children }: P) => h('p', null, children);
export const Card = ({ children }: P) => h('section', null, children);
export const Stack = ({ children }: P) => h('div', null, children);
export const View = Stack;
export const Pressable = Stack;
export const Icon = () => null;
export const StatusIndicator = () => null;
export const AppButton = ({ title, onPress }: P) => h('button', { onClick: onPress as () => void }, title as string);
export const AppState = { addEventListener: () => ({ remove() {} }) };
export const useTheme = () => ({
  theme: {
    mode: 'light', colors: {}, status: {}, spacing: {}, sizes: {}, radii: {}, scores: {},
  },
});

export const world = {
  size: 'full',
  /** `undefined`: not answered yet. */
  connection: undefined as unknown,
  overview: null as unknown,
  zones: null as unknown,
  battery: null as unknown,
  nights: null as unknown[] | null,
  imported: { ready: true, enabled: false, needsPermission: false },
  granted: false,
  strap: { ready: true, paired: null as unknown },
  scale: { ready: true, paired: null as unknown },
  asked: [] as string[],
};
export const useWorkoutResource = (spec: { path: string }, enabled = true) => {
  if (enabled) world.asked.push(spec.path);
  const data =
    spec.path === '/api/oura/connection' ? world.connection
      : spec.path === '/api/body-battery' ? world.battery
        : spec.path === '/api/body-metadata' && enabled ? world.overview
          : spec.path === '/api/zone-minutes' && enabled ? world.zones : null;
  return { data: data ?? null, loading: false, error: null, refresh() {} };
};
export const batterySpec = () => ({ path: '/api/body-battery' });
export const readinessSpec = () => ({ path: '/api/readiness-score' });
export const bodyOverviewSpec = () => ({ path: '/api/body-metadata' });
export const zoneSpec = () => ({ path: '/api/zone-minutes' });
export const useHealthClock = () => ({ today: '2026-01-15', timezone: 'Europe/London' });
export const useHealthSleep = () => [];
export const useHealthSelector = (select: (state: unknown) => unknown) => select({ sleep: world.nights });
export const useAppleImportSelector = (select: (state: unknown) => unknown) => select(world.imported);
const noNights: unknown[] = [];
export const useAppleSleep = () => ({ nights: noNights });
export const deviceHealthGranted = async () => world.granted;
const session = (read: () => unknown) => ({ subscribe: () => () => {}, getSnapshot: read });
export const useStrapSession = () => session(() => world.strap);
export const useScaleSession = () => session(() => world.scale);
export const useHome = () => ({ preferences: { energyHeroSize: world.size } });
export const useWeather = () => ({ settings: null });
export const backgroundScene = () => null;
export const batteryColor = () => '';
export const layoutMotion = () => {};
export const useReducedMotion = () => true;
export const BodyBatteryDetails = () => null;
export const EnergyGauge = ({ children }: P) => h('div', null, children);
export const HomeScores = () => h('div', null, 'scores');
export const deviceHealthName = 'Health Connect';
export const ExpanderRow = ({ expanded, ...props }: Record<string, unknown>) =>
  (AppButton as (p: Record<string, unknown>) => unknown)({ ...props, accessibilityState: { expanded } });
