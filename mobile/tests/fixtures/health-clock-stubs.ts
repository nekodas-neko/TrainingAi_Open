// Stand-ins for what HealthDataProvider imports (#4365): a fake store a test can publish from, and
// the contexts it reads. The provider, `useHealthData` and `useHealthClock` run for real.
export const control = { timezone: 'Australia/Brisbane' };
export const useLocalStorage = () => ({ account: () => ({}) });
export const useAccountContext = () => ({ dataReader: null });
export const useWorkoutContext = () => ({ timezone: control.timezone, invalidate: () => {} });
export const useWorkoutResources = () => null;
export const useAppleSleep = () => ({ ready: false, nights: [] });
export const randomUUID = () => 'id';
export const onResume = () => ({ remove: () => {} });
