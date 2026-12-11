import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react';
import {
  Keyboard,
  ScrollView,
  TextInput,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
} from 'react-native';

import { offsetToRevealBox } from './keyboard-avoid';

type DragScroll = {
  begin: (pageY: number, onScroll: (delta: number) => void) => void;
  move: (pageY: number) => void;
  end: () => void;
};
const Context = createContext<DragScroll | null>(null);
export const useDragScroll = () => useContext(Context);
export function ReorderScrollView({
  children,
  onScroll,
  onLayout,
  onContentSizeChange,
  onScrollBeginDrag,
  onScrollEndDrag,
  onMomentumScrollEnd,
  scrollEnabled = true,
  scrollRef,
  trackScroll = false,
  scrollEventThrottle,
  ...props
}: ScrollViewProps & {
  scrollRef?: Ref<ScrollView>;
  /** Follow the offset every frame (a rearrange drag auto-scrolls from it). Off: nothing per frame. */
  trackScroll?: boolean;
}) {
  const view = useRef<ScrollView>(null);
  const attach = useCallback(
    (node: ScrollView | null) => {
      view.current = node;
      if (typeof scrollRef === 'function') scrollRef(node);
      else if (scrollRef) scrollRef.current = node;
    },
    [scrollRef],
  );
  const [dragging, setDragging] = useState(false);
  const geometry = useRef({ top: 0, height: 0, content: 0, offset: 0 });
  const drag = useRef<{
    pageY: number;
    origin: number;
    onScroll: (delta: number) => void;
  } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    drag.current = null;
  };
  useEffect(() => stop, []);
  // The tracked offset can be stale (the handler is off at rest, and a fling can end unseen), so
  // the real one is the gap between the scroll view's top and its content's top in the window.
  const readOffset = useCallback((then: (offset: number) => void) => {
    // getInnerViewRef is on the runtime ScrollView but missing from its type declarations.
    const scroller = view.current as
      | (ScrollView & {
          getInnerViewRef?: () => {
            measureInWindow?: (cb: (x: number, y: number) => void) => void;
          } | null;
        })
      | null;
    const outer = scroller?.getNativeScrollRef?.();
    const inner = scroller?.getInnerViewRef?.();
    if (!outer || !inner?.measureInWindow) return;
    outer.measureInWindow((_, top, __, height) => {
      geometry.current.top = top;
      geometry.current.height = height;
      inner.measureInWindow?.((___, contentTop) => {
        const offset = Math.max(0, top - contentTop);
        geometry.current.offset = offset;
        then(offset);
      });
    });
  }, []);
  useEffect(() => {
    if (trackScroll) readOffset(() => {});
  }, [trackScroll, readOffset]);
  // When the keyboard opens, bring a focused box inside this scroll view above it (#4590). The
  // container has just been padded by the keyboard's height, so wait for that layout to settle.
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
            // Fails for a box outside this scroll view (a page behind a sheet): leave it alone.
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
  }, [readOffset]);
  const control = useMemo<DragScroll>(
    () => ({
      begin(pageY, onDragScroll) {
        stop();
        setDragging(true);
        const started = { pageY, origin: geometry.current.offset, onScroll: onDragScroll };
        drag.current = started;
        view.current?.getNativeScrollRef()?.measureInWindow((_, top, __, height) => {
          geometry.current.top = top;
          geometry.current.height = height;
        });
        readOffset((offset) => {
          if (drag.current === started) started.origin = offset;
        });
        timer.current = setInterval(() => {
          const current = drag.current;
          const layout = geometry.current;
          if (!current || !layout.height) return;
          const edge = Math.min(72, layout.height / 4);
          const localY = current.pageY - layout.top;
          const strength =
            localY < edge
              ? -Math.min(1, (edge - localY) / edge)
              : localY > layout.height - edge
                ? Math.min(1, (localY - layout.height + edge) / edge)
                : 0;
          const offset = Math.max(
            0,
            Math.min(layout.content - layout.height, layout.offset + strength * 12),
          );
          if (!strength || offset === layout.offset) return;
          layout.offset = offset;
          view.current?.scrollTo({ y: offset, animated: false });
          current.onScroll(offset - current.origin);
        }, 32);
      },
      move(pageY) {
        if (drag.current) drag.current.pageY = pageY;
      },
      end() {
        stop();
        setDragging(false);
      },
    }),
    [readOffset],
  );
  const rest = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    geometry.current.offset = event.nativeEvent.contentOffset.y;
  };
  return (
    <Context.Provider value={control}>
      <ScrollView
        {...props}
        ref={attach}
        scrollEnabled={scrollEnabled && !dragging}
        scrollEventThrottle={trackScroll || onScroll ? (scrollEventThrottle ?? 16) : undefined}
        onLayout={(event) => {
          geometry.current.height = event.nativeEvent.layout.height;
          onLayout?.(event);
        }}
        onContentSizeChange={(width, height) => {
          geometry.current.content = height;
          onContentSizeChange?.(width, height);
        }}
        onScroll={
          trackScroll || onScroll
            ? (event) => {
                geometry.current.offset = event.nativeEvent.contentOffset.y;
                onScroll?.(event);
              }
            : undefined
        }
        // Resting offsets arrive without a per-frame handler, so a rearrange that starts after
        // a scroll (even one the handler was off for) begins from where the list stopped.
        onScrollBeginDrag={(event) => {
          rest(event);
          onScrollBeginDrag?.(event);
        }}
        onScrollEndDrag={(event) => {
          rest(event);
          onScrollEndDrag?.(event);
        }}
        onMomentumScrollEnd={(event) => {
          rest(event);
          onMomentumScrollEnd?.(event);
        }}
      >
        {children}
      </ScrollView>
    </Context.Provider>
  );
}
