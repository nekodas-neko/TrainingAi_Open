import { useSyncExternalStore } from 'react';

// Whether any sheet is over the page. Each sheet registers here while presented, so a screen can
// tell that what it drew is hidden without knowing which of its parts opened the sheet (#4155).
let count = 0;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

/** Call when a cover appears; the returned function, once it is gone. */
export function cover(): () => void {
  count++;
  changed();
  let lifted = false;
  return () => {
    if (lifted) return;
    lifted = true;
    count--;
    changed();
  };
}

export const isCovered = () => count > 0;

export function subscribeCovers(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useCovered = () => useSyncExternalStore(subscribeCovers, isCovered, isCovered);
