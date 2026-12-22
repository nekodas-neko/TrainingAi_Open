// Stand-ins for what the Oura feed, the ring-battery alert and the workout data provider import from
// the rest of the app (#4467). A test sets `world` before rendering; the components and the
// `WorkoutResources` behind them are the real ones.
import type { WorkoutResources } from '../../src/features/workouts/data/WorkoutResources.ts';

export const world: {
  reader: object | null;
  storage: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void> };
  account: unknown;
  alerts: { title: string; body: string }[];
  resources: WorkoutResources | null;
} = {
  reader: null,
  storage: { get: async () => null, set: async () => {} },
  account: null,
  alerts: [],
  resources: null,
};
export const useAccountContext = () => ({ dataReader: world.reader });
export const useLocalStorage = () => ({
  device: () => world.storage,
  account: () => world.account,
});
export const useWorkoutContext = () => ({ invalidate: () => {} });
export const randomUUID = () => crypto.randomUUID();
export const deviceAlert = async (title: string, body: string) => {
  world.alerts.push({ title, body });
};
