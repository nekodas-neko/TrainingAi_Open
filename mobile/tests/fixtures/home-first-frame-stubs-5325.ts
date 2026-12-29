// What the REAL HomeProvider imports, standing in (#5325): the account's surroundings and the timers.
export const AppState = { currentState: 'active' };
export const randomUUID = () => '10000000-0000-4000-8000-000000000007';
export const onResume = () => ({ remove() {} });
export const pacedSync = () => ({ remove() {}, resume() {}, automatic() {} });
export const queueConnection = (reader: unknown) => reader;
export const useAccountContext = () => ({ dataReader: null });
export const useLocalStorage = () => null;
export const useWorkoutResources = () => null;
export const useWorkoutContext = () => ({ invalidate() {} });
export const useHealthClock = () => ({ today: '2026-03-25' });
export const homeChanged = () => () => {};
export const deviceTimezone = () => 'UTC';
