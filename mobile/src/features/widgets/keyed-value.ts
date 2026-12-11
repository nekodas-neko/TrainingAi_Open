import { useRef } from 'react';

/**
 * `value` as it was on the last render where one of `keys` changed (compared with Object.is).
 * A render that rebuilds `value` but leaves every key alone gets the same object back, so a memo
 * or effect that takes it as a dependency re-runs exactly when the keys change.
 */
export function useKeyedValue<T>(value: T, keys: readonly unknown[]): T {
  const held = useRef({ keys, value });
  const same =
    held.current.keys.length === keys.length &&
    keys.every((key, index) => Object.is(key, held.current.keys[index]));
  if (!same) held.current = { keys, value };
  return held.current.value;
}
