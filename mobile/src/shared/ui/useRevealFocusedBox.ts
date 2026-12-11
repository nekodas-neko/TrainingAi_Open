import { useEffect, type RefObject } from 'react';
import { Keyboard, TextInput, type ScrollView } from 'react-native';
import { offsetToRevealBox } from './keyboard-avoid';

/**
 * When the keyboard opens, brings a focused box inside this scroll view above it (#4590). The
 * container has just been padded by the keyboard's height, so wait for that layout to settle.
 * `readOffset` reads the scroll view's true offset. A box outside this scroll view (a page behind a
 * sheet) fails to measure against it and is left alone.
 */
export function useRevealFocusedBox(
  view: RefObject<ScrollView | null>,
  readOffset: (then: (offset: number) => void) => void,
) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const subscription = Keyboard.addListener('keyboardDidShow', (event) => {
      const keyboardTop = event.endCoordinates?.screenY;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const input = TextInput.State.currentlyFocusedInput?.();
        const scroller = view.current as
          | (ScrollView & { getInnerViewRef?: () => unknown })
          | null;
        const outer = scroller?.getNativeScrollRef?.();
        const inner = scroller?.getInnerViewRef?.();
        if (!input || !outer || !inner || typeof keyboardTop !== 'number') return;
        outer.measureInWindow((_, top, __, height) => {
          const visibleHeight = Math.min(height, keyboardTop - top);
          readOffset((offset) => {
            input.measureLayout(
              inner as never,
              (_x: number, contentY: number, _w: number, boxHeight: number) => {
                const next = offsetToRevealBox({ contentY, boxHeight, offset, visibleHeight });
                if (next !== null) view.current?.scrollTo({ y: next, animated: true });
              },
              () => {},
            );
          });
        });
      }, 120);
    });
    return () => {
      subscription.remove();
      if (timer) clearTimeout(timer);
    };
  }, [view, readOffset]);
}
