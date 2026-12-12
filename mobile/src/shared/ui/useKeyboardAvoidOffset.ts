import { useCallback, useRef, useState } from 'react';
import type { KeyboardAvoidingView, LayoutChangeEvent, View } from 'react-native';
import { keyboardOffsetFor } from './keyboard-avoid';

/**
 * `keyboardVerticalOffset` for a page's KeyboardAvoidingView. React Native measures the overlap
 * from the `y` of the view's layout, which is relative to its parent, while the keyboard's top is
 * in window coordinates. The pages sit under the app's top safe-area inset, so the two differ by
 * that distance (#4590). Measured, not assumed: window top minus layout `y`.
 */
export function useKeyboardAvoidOffset() {
  const ref = useRef<KeyboardAvoidingView>(null);
  const [offset, setOffset] = useState(0);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const frameY = event.nativeEvent.layout.y;
    // The component keeps its drawn View in `viewRef` (typed as a class, so reach it through it).
    const node = (ref.current as unknown as { viewRef?: { current: View | null } } | null)?.viewRef?.current;
    node?.measureInWindow((_x, windowY) => {
      const next = keyboardOffsetFor(windowY, frameY);
      setOffset((previous) => (previous === next ? previous : next));
    });
  }, []);
  return { ref, onLayout, keyboardVerticalOffset: offset };
}
