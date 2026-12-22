// Stand-ins for what the workout catalogue and journal providers import (#4390).
export const useAccountContext = () => ({
  dataReader: null,
  state: { status: "signedIn" },
});
export const useLocalStorage = () => ({});
export const useWorkoutContext = () => ({ invalidate: () => {} });
export const useWorkoutResources = () => null;
export const randomUUID = () => "id-1";
