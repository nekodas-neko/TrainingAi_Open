import { useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';

// One read and one listener for the whole app, shared by every user of the hook. Until the system
// has answered, motion is treated as reduced, as it always was; once known, the first frame of a
// new user of the hook already has the real value.
let reduced = true;
let started = false;
const listeners = new Set<() => void>();
function set(value: boolean) {
  if (value === reduced) return;
  reduced = value;
  for (const listener of listeners) listener();
}
function start() {
  if (started) return;
  started = true;
  AccessibilityInfo.addEventListener('reduceMotionChanged', set);
  void AccessibilityInfo.isReduceMotionEnabled()
    .then(set)
    .catch(() => {});
}
function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const read = () => reduced;
export function useReducedMotion() {
  return useSyncExternalStore(subscribe, read, read);
}
