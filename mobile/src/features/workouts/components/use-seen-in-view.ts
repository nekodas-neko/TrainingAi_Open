import { useEffect, useRef, type RefObject } from 'react';
import type { View } from 'react-native';
import { checkInView } from '../logging/rest-layout';

/** How often a question not yet seen is looked for: it can scroll or be pushed into view. */
const LOOK_MS = 500;

/**
 * While `waiting`, calls `seen` once `target` is wholly inside `viewport`. The caller stops waiting
 * when the app is not on screen or something covers the page.
 */
export function useSeenInView(
  target: RefObject<View | null>,
  viewport: RefObject<View | null>,
  padding: number,
  waiting: string | null,
  seen: () => void,
) {
  const latest = useRef(seen);
  latest.current = seen;
  useEffect(() => {
    if (waiting === null) return;
    const look = () =>
      checkInView(target.current, viewport.current, padding, () => latest.current());
    const timer = setInterval(look, LOOK_MS);
    look();
    return () => clearInterval(timer);
  }, [padding, target, viewport, waiting]);
}
