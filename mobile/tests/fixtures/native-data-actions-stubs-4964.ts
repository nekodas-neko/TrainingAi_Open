// #4964: stand-ins for every provider useNativeDataActions reads, so account deletion's local wipe runs alone.
export const wiped: string[] = [];
export const during = { current: () => {} };
const storage = {
  clearAccount: async (origin: string, userId: string) => {
    during.current();
    wiped.push(`${origin} ${userId}`);
  },
};
export const useLocalStorage = () => storage;
export const useAccountContext = () => ({ dataReader: { origin: 'https://example.com', userId: 'u1' } });
export const clearMapTiles = async () => {};
export const useHealthData = () => ({});
export const useHome = () => ({});
export const useNutrition = () => ({});
export const useWorkoutJournal = () => ({});
export const useTrainingSync = () => ({});
export const useAppleImport = () => ({});
export const useWorkoutContext = () => ({});
export const useWorkoutResources = () => null;
export const refreshAccountViews = async () => {};
export const useActivities = () => ({});
export const useHistoryQueue = () => ({});
export const useHistoryDownload = () => ({});
export const useStrapSession = () => null;
export const useScaleSession = () => null;
export const phoneOnlyLines = () => [];
export const pendingChanges = () => 0;
export const refusedSamplesNote = () => null;
export const cutReadingsNote = () => null;
export const unsavedNote = () => null;
export const lostNote = () => null;
export const useQueued = () => 0;
export const useDroppedSamples = () => ({ refused: 0, cut: 0 });
export const useCutReadings = () => 0;
export const useUnsaved = () => 0;
export const useLost = () => 0;
export const deviceHealthName = 'Health Connect';
export const useTrials = () => ({ state: null });
export const TRIAL_IDS: string[] = [];
export const runSyncNow = async () => {};
export const syncNowShared = {
  subscribe: () => () => {},
  getSnapshot: () => snapshot,
  run: async () => {},
};
const snapshot = { busy: false, error: null, message: null, finishedAt: null };
