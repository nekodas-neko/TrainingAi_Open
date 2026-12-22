// Stands in for everything WorkoutJournalProvider reads, so it can be rendered alone: records each store
// it builds (the arguments it hands the constructor) and lets a test change the account's resources.
export const built: { args: unknown[] }[] = [];
export const world: { resources: unknown; connection: unknown } = { resources: null, connection: null };
// Stable between renders, as the real providers are, so only a real change rebuilds the store.
const storage = { account: () => ({}) };
const workouts = { invalidate() {} };
export function useLocalStorage() {
  return storage;
}
export function useAccountContext() {
  return { dataReader: world.connection };
}
export function useWorkoutContext() {
  return workouts;
}
export function useWorkoutResources() {
  return world.resources;
}
export const randomUUID = () => 'id';
export const onResume = () => ({ remove() {} });
const snapshot = { data: {}, ready: false, busy: false, syncing: false, saveStatus: 'saved', message: null, savedFallbackFor: null };
export class WorkoutJournalStore {
  constructor(...args: unknown[]) {
    built.push({ args });
  }
  subscribe = () => () => {};
  getSnapshot = () => snapshot;
  initialize = async () => {};
  sync = async () => {};
  cancel = () => {};
}
