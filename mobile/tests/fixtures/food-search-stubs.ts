// Stand-ins for what WorkoutDataProvider imports from the rest of the app (#4432). The tests give
// its resource provider a real WorkoutResources, so none of these is reached.
export const useLocalStorage = () => ({});
export const useAccountContext = () => ({ dataReader: null });
export const useWorkoutContext = () => ({ invalidate: () => {} });
export const onResume = () => ({ remove: () => {} });
export const useConnectivityProbe = () => {};
export const randomUUID = () => crypto.randomUUID();
