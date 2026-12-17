// #4824 review round 2: the providers the Trial hooks read, replaced by a phone whose storage can be made to throw on `get`.
export const phone = new Map<string, string>();
// `only`, when set, limits the failure to those keys.
export const control = { down: false, sets: 0, removes: 0, only: null as string[] | null, failSets: false };
const scoped = {
  get: async (key: string) => {
    if (control.down && (!control.only || control.only.includes(key))) throw new Error('disk');
    return phone.get(key) ?? null;
  },
  set: async (key: string, value: string) => {
    control.sets += 1;
    if (control.failSets) throw new Error('disk full');
    phone.set(key, value);
  },
  remove: async (key: string) => {
    control.removes += 1;
    phone.delete(key);
  },
};
const account = { account: () => scoped };
const reader = { origin: 'https://example.test', userId: 'user-a' };
export const useLocalStorage = () => account;
export const useAccountContext = () => ({ dataReader: reader });
