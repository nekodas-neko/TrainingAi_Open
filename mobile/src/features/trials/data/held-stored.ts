import { registerAccountCache } from '../../../core/account-caches';

// The last value read or saved per account and key in this run, so a repeat visit never waits on storage.
export const held = new Map<string, unknown>();
export const clearHeldTrialStored = registerAccountCache(() => held.clear());
export const heldStoredKey = (accountKey: string, storageKey: string) => `${accountKey}|${storageKey}`;

const watchers = new Set<(heldKey: string) => void>();
/** A value changed somewhere other than the screen holding it (a prune): a mounted reader takes the new one. */
export function replaceHeld(heldKey: string, value: unknown) {
  held.set(heldKey, value);
  watchers.forEach((watcher) => watcher(heldKey));
}
export function watchHeld(watcher: (heldKey: string) => void) {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}
