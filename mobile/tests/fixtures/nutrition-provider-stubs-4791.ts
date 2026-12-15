// Stand-ins for what NutritionProvider imports (#4791). The provider, its hooks and the store run
// for real; the account, storage and home contexts are not needed with a store passed in.
export const useLocalStorage = () => ({ account: () => ({}) });
export const useAccountContext = () => ({ dataReader: null });
export const useWorkoutDraft = (_key: string, _schema: unknown, initial: unknown) => ({
  value: initial,
  setValue: () => {},
});
export const useHomeState = () => ({ preferences: {}, store: null });
export const useWorkoutResources = () => null;
export const randomUUID = () => 'id';
export const onResume = () => ({ remove: () => {} });
export const onReconnect = () => ({ remove: () => {} });
