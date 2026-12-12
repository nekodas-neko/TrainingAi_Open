import { useEffect, type RefObject } from 'react';
import { Keyboard, TextInput, type ScrollView } from 'react-native';
import { offsetToRevealBox, REVEAL_SETTLE_MS } from './keyboard-avoid';

type Scroller = ScrollView & {
  getInnerViewRef?: () => {
    measureInWindow?: (cb: (x: number, y: number) => void) => void;
  } | null;
};

/**
 * A scroll view's true offset: the gap between its top and its content's top in the window. A
 * tracked offset can be stale (the handler is off at rest, and a fling can end unseen).
 * Also hands back the scroll view's window top and height.
 */
export function readScrollOffset(
  view: RefObject<ScrollView | null>,
  then: (offset: number, top: number, height: number) => void,
) {
  // getInnerViewRef is on the runtime ScrollView but missing from its type declarations.
  const scroller = view.current as Scroller | null;
  const outer = scroller?.getNativeScrollRef?.();
  const inner = scroller?.getInnerViewRef?.();
  if (!outer || !inner?.measureInWindow) return;
  outer.measureInWindow((_, top, __, height) => {
    inner.measureInWindow?.((___, contentTop) => {
      then(Math.max(0, top - contentTop), top, height);
    });
  });
}

/**
 * When the keyboard opens, brings a focused box inside this scroll view above it (#4590). The
 * container has just been padded by the keyboard's height, so wait `REVEAL_SETTLE_MS` for that
 * layout to settle. A box outside this scroll view (a page behind a
 * sheet) fails to measure against it and is left alone.
 */
export function useRevealFocusedBox(view: RefObject<ScrollView | null>) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const subscription = Keyboard.addListener('keyboardDidShow', (event) => {
      const keyboardTop = event.endCoordinates?.screenY;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const input = TextInput.State.currentlyFocusedInput?.();
        const inner = (view.current as Scroller | null)?.getInnerViewRef?.();
        if (!input || !inner || typeof keyboardTop !== 'number') return;
        readScrollOffset(view, (offset, top, height) => {
          const visibleHeight = Math.min(height, keyboardTop - top);
          input.measureLayout(
            inner as never,
            (_x: number, contentY: number, _w: number, boxHeight: number) => {
              const next = offsetToRevealBox({ contentY, boxHeight, offset, visibleHeight });
              if (next !== null) view.current?.scrollTo({ y: next, animated: true });
            },
            () => {},
          );
        });
      }, REVEAL_SETTLE_MS);
    });
    return () => {
      subscription.remove();
      if (timer) clearTimeout(timer);
    };
  }, [view]);
}
