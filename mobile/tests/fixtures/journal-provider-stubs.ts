// Stand-ins for what WorkoutJournalProvider imports from the rest of the app (#4388). The tests hand
// the provider a real store, so none of these is reached except `onResume` and `randomUUID`.
export const useLocalStorage = () => ({});
export const useAccountContext = () => ({ dataReader: null });
export const useWorkoutContext = () => ({ invalidate: () => {} });
export const useWorkoutResources = () => null;
export const onResume = () => ({ remove: () => {} });
export const randomUUID = () => crypto.randomUUID();
