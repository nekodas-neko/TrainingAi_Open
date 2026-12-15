// #4768: the providers useTrials reads, replaced by an in-memory phone.
const data = new Map<string, string>();
export const phone = data;
const scoped = {
  get: async (key: string) => data.get(key) ?? null,
  set: async (key: string, value: string) => void data.set(key, value),
  remove: async (key: string) => void data.delete(key),
};
const account = { account: () => scoped };
const reader = { origin: 'https://example.test', userId: 'user-a' };
export const useLocalStorage = () => account;
export const useAccountContext = () => ({ dataReader: reader });
export const useWorkoutResources = () => ({});
export const forgetTrialViews = async () => {};
export const clearHeldSleepNeed = () => {};
