import { useCallback, useLayoutEffect, useRef } from 'react';

/** Longer than a double tap, shorter than reading a button's new name and pressing it. */
export const SETTLE_MS = 500;

/**
 * For buttons that change what they do in place: a press just after `meaning` changes was aimed at
 * what was there before (#5089). Nothing is disabled or redrawn, so a press from the notification,
 * a widget or a screen reader is untouched past that moment.
 */
export function useSettledPress(meaning: string) {
  const shown = useRef(meaning);
  const changed = useRef(0);
  useLayoutEffect(() => {
    if (shown.current === meaning) return;
    shown.current = meaning;
    changed.current = Date.now();
  }, [meaning]);
  return useCallback(
    (press: () => void) => () => {
      const since = Date.now() - changed.current;
      // A clock set back since the change must not hold the button.
      if (since >= SETTLE_MS || since < 0) press();
    },
    [],
  );
}
export type SettledPress = ReturnType<typeof useSettledPress>;
