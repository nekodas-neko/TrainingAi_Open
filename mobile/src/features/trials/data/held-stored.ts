import { registerAccountCache } from '../../../core/account-caches';

// The last value read or saved per account and key in this run, so a repeat visit never waits on storage.
export const held = new Map<string, unknown>();
export const clearHeldTrialStored = registerAccountCache(() => held.clear());
export const heldStoredKey = (accountKey: string, storageKey: string) => `${accountKey}|${storageKey}`;
